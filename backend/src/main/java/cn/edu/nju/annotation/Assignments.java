package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.DemoTask.ACTOR;
import static cn.edu.nju.annotation.DemoTask.RELATIONS;
import static cn.edu.nju.annotation.Elements.Issue;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;

import com.fasterxml.jackson.core.type.TypeReference;
import java.util.List;
import java.util.Objects;
import java.util.function.Function;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class Assignments {
    record Summary(String id, String title, boolean submitted) {}

    record Data(Range range, List<Item> items, List<RelationGraph.Row> rows, int nextNumber) {}

    record State(
            String id,
            String title,
            String text,
            boolean submitted,
            boolean open,
            long version,
            String binding,
            RuleCatalog.Definition rules,
            Data data) {
        void check(Long expected, String expectedBinding, boolean withdrawing) {
            if (!open) throw new Failure(409, "标注阶段已结束。");
            if (!Objects.equals(expected, version) || !binding.equals(expectedBinding)) throw stale();
            if (submitted != withdrawing) {
                throw new Failure(409, submitted ? "已提交，请先撤回再编辑。" : "暂无可撤回的提交。");
            }
        }
    }

    interface Change {
        Long version();

        String binding();
    }

    enum Operation {
        SAVE,
        SUBMIT,
        WITHDRAW
    }

    private static final String ASSIGNED =
            """
            from document d join assignment a on d.id = a.document_id
            join demo_task t on d.task_id = t.id
            left join relation_basis b on b.document_id = d.id
            where a.actor = ? and t.id = ? and a.assigned and not d.excluded
            """;
    private final JdbcTemplate jdbc;
    private final StoredRequests requests;
    private final RuleCatalog catalog;

    Assignments(JdbcTemplate jdbc, StoredRequests requests, RuleCatalog catalog) {
        this.jdbc = jdbc;
        this.requests = requests;
        this.catalog = catalog;
    }

    List<Summary> list(String task) {
        return jdbc.query(
                "select d.id, title, submitted " + ASSIGNED + " order by d.id",
                (rs, i) -> new Summary(rs.getString(1), rs.getString(2), rs.getBoolean(3)),
                ACTOR,
                task);
    }

    State read(String task, String id, boolean lock) {
        String sql =
                """
                select d.title, d.body, a.submitted, a.version, t.stage_open,
                       coalesce(b.range_start,a.range_start), coalesce(b.range_end,a.range_end),
                       coalesce(b.items,a.items), d.body_version, t.guide_version, t.label_version, a.generation,
                       b.version as basis_version, a.relation_rows, a.next_number
                """
                        + ASSIGNED
                        + " and d.id = ?"
                        + (lock ? " for update of d, a" : "");
        var states =
                jdbc.query(
                        sql,
                        (rs, i) -> {
                            var rules =
                                    catalog.find(rs.getString("guide_version"), rs.getString("label_version"))
                                            .orElseThrow(() -> new Failure(409, "当前规范与任务绑定的指南和标签体系版本不匹配。"));
                            var binding =
                                    String.join(
                                            "/",
                                            task,
                                            id,
                                            ACTOR,
                                            rs.getString("body_version"),
                                            rules.guideVersion(),
                                            rules.labelVersion(),
                                            rs.getString("generation"));
                            String text = rs.getString("body");
                            var data =
                                    new Data(
                                            new Range(rs.getInt(6), rs.getInt(7)),
                                            requests.decode(rs.getString(8), new TypeReference<>() {}),
                                            requests.decode(rs.getString("relation_rows"), new TypeReference<>() {}),
                                            rs.getInt("next_number"));
                            if (task.equals(RELATIONS)) {
                                var version = rs.getString("basis_version");
                                if (version == null
                                        || !Elements.check(rules.entries(), text, data.range, data.items, true)
                                                .isEmpty()) {
                                    throw new Failure(409, "命题基准无效，请核对命题终版。");
                                }
                                binding += "/" + version;
                            }
                            return new State(
                                    id,
                                    rs.getString("title"),
                                    text,
                                    rs.getBoolean("submitted"),
                                    rs.getBoolean("stage_open"),
                                    rs.getLong("version"),
                                    binding,
                                    rules,
                                    data);
                        },
                        ACTOR,
                        task,
                        id);
        if (states.isEmpty()) throw new Failure(403, "该文书未分配给你或已被排除。");
        return states.getFirst();
    }

    @Transactional
    public <T> T write(
            String task,
            String id,
            Operation op,
            Change change,
            String key,
            Class<T> response,
            Function<State, Data> validate,
            Function<State, T> copy) {
        jdbc.queryForObject("select id from demo_task where id = ? for update", String.class, task);
        State state = read(task, id, true);
        return requests.execute(
                ACTOR,
                key,
                List.of(id, op, change),
                response,
                () -> {
                    boolean withdrawing = op == Operation.WITHDRAW;
                    state.check(change.version(), change.binding(), withdrawing);
                    Data data = withdrawing ? state.data : validate.apply(state);
                    update(task, id, op, state.version, data);
                    return copy.apply(read(task, id, false));
                });
    }

    private void update(String task, String id, Operation op, long version, Data data) {
        int updated;
        if (task.equals(RELATIONS)) {
            updated =
                    jdbc.update(
                            """
                            update assignment set relation_rows=?::jsonb, next_number=?, submitted=?, version=version+1
                            where document_id=? and actor=? and version=?
                            """,
                            requests.json(data.rows),
                            data.nextNumber,
                            op == Operation.SUBMIT,
                            id,
                            ACTOR,
                            version);
        } else {
            updated =
                    jdbc.update(
                            """
                            update assignment set range_start=?, range_end=?, items=?::jsonb,
                                   submitted=?, version=version+1 where document_id=? and actor=? and version=?
                            """,
                            data.range.start(),
                            data.range.end(),
                            requests.json(data.items),
                            op == Operation.SUBMIT,
                            id,
                            ACTOR,
                            version);
        }
        if (updated != 1) throw stale();
        jdbc.update("update demo_task set revision = revision + 1 where id = ?", task);
    }

    private static Failure stale() {
        return new Failure(409, "文书、分配或标注已有更新，请核对最新内容。");
    }

    static final class Failure extends RuntimeException {
        final int status;
        final List<Issue> issues;

        Failure(int status, String message) {
            this(status, message, List.of());
        }

        Failure(int status, String message, List<Issue> issues) {
            super(message);
            this.status = status;
            this.issues = issues;
        }
    }
}
