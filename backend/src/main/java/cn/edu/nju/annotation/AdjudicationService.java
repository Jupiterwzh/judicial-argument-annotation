package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Adjudications.Change;
import static cn.edu.nju.annotation.Adjudications.Copy;
import static cn.edu.nju.annotation.Assignments.Failure;
import static cn.edu.nju.annotation.Assignments.Summary;
import static cn.edu.nju.annotation.PropositionComparison.Submission;

import com.fasterxml.jackson.core.type.TypeReference;
import java.util.List;
import java.util.Objects;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class AdjudicationService {
    enum Operation {
        SAVE,
        RESET,
        FINALIZE
    }

    private record State(Copy copy, boolean open, PropositionComparison comparison) {}

    private static final String ASSIGNED =
            """
            from proposition_adjudication a join document d on d.id = a.document_id
            join demo_task t on t.id = d.task_id
            where t.id = ? and a.actor = ? and not d.excluded
            """;
    private final JdbcTemplate jdbc;
    private final StoredRequests requests;
    private final RuleCatalog catalog;

    AdjudicationService(JdbcTemplate jdbc, StoredRequests requests, RuleCatalog catalog) {
        this.jdbc = jdbc;
        this.requests = requests;
        this.catalog = catalog;
    }

    @Transactional
    public void open(String id, List<Submission> submissions, String actor) {
        var comparison =
                jdbc.queryForObject(
                        """
                        select body,guide_version,label_version from document d join demo_task t on t.id=d.task_id
                        where d.id=? and not d.excluded for update of t,d
                        """,
                        (rs, i) -> {
                            var rules =
                                    catalog.find(rs.getString("guide_version"), rs.getString("label_version"))
                                            .orElseThrow();
                            return PropositionComparison.compare(rs.getString("body"), rules.entries(), submissions);
                        },
                        id);
        Objects.requireNonNull(comparison);
        var work = AdjudicationWork.initial(comparison);
        boolean exact = comparison.exact();
        if (!exact && submissions.stream().anyMatch(s -> s.source().equals(actor))) {
            throw new IllegalArgumentException("标注者不能兼任裁定者。");
        }
        int inserted =
                jdbc.update(
                        """
                        insert into proposition_adjudication(document_id,submissions,actor,work,finalized_at)
                        values (?,?::jsonb,?,?::jsonb,case when ? then now() end)
                        on conflict do nothing
                        """,
                        id,
                        requests.json(submissions),
                        exact ? null : actor,
                        requests.json(work),
                        exact);
        if (inserted == 1 && exact) publish(id, 0, work);
    }

    List<Summary> list(String task, String actor) {
        return jdbc.query(
                "select d.id,d.title,a.finalized_at is not null " + ASSIGNED + " order by d.id",
                (rs, i) -> new Summary(rs.getString(1), rs.getString(2), rs.getBoolean(3)),
                task,
                actor);
    }

    Copy get(String task, String actor, String id) {
        return read(task, actor, id, false).copy;
    }

    private State read(String task, String actor, String id, boolean lock) {
        String sql =
                """
                select d.title,d.body,d.body_version,t.guide_version,t.label_version,t.stage_open,
                    a.generation,a.version,a.submissions,a.work,a.finalized_at,a.legacy_work is not null as legacy
                """
                        + ASSIGNED
                        + " and d.id = ?"
                        + (lock ? " for update of d,a" : "");
        var result =
                jdbc.query(
                        sql,
                        (rs, i) -> {
                            var rules =
                                    catalog.find(rs.getString("guide_version"), rs.getString("label_version"))
                                            .orElseThrow(() -> new Failure(409, "找不到任务绑定的标注规范。"));
                            String binding =
                                    String.join(
                                            "/",
                                            task,
                                            id,
                                            actor,
                                            rs.getString("body_version"),
                                            rules.guideVersion(),
                                            rules.labelVersion(),
                                            rs.getString("generation"));
                            var text = rs.getString("body");
                            List<Submission> submissions =
                                    requests.decode(rs.getString("submissions"), new TypeReference<>() {});
                            var comparison = PropositionComparison.compare(text, rules.entries(), submissions);
                            AdjudicationWork work = requests.decode(rs.getString("work"), new TypeReference<>() {});
                            var copy =
                                    new Copy(
                                            id,
                                            rs.getString("title"),
                                            text,
                                            rs.getTimestamp("finalized_at") != null,
                                            rs.getLong("version"),
                                            binding,
                                            rules.entries(),
                                            submissions,
                                            comparison.groups(),
                                            work.range(),
                                            rs.getBoolean("legacy"),
                                            work.rangeConfirmed(),
                                            work.items(),
                                            work.confirmed());
                            return new State(copy, rs.getBoolean("stage_open"), comparison);
                        },
                        task,
                        actor,
                        id);
        if (result.isEmpty()) throw new Failure(403, "该文书未分配给你裁定或已被排除。");
        return result.getFirst();
    }

    @Transactional
    public Copy write(String task, String actor, String id, Operation op, Change change, String key) {
        jdbc.queryForObject("select id from demo_task where id=? for update", String.class, task);
        var state = read(task, actor, id, true);
        return requests.execute(
                actor,
                key,
                List.of(task, id, op, change),
                Copy.class,
                () -> {
                    var copy = state.copy;
                    if (copy.submitted() || !state.open) throw new Failure(409, "已定稿或裁定阶段已结束。");
                    if (!Objects.equals(copy.version(), change.version()) || !copy.binding().equals(change.binding())) {
                        throw new Failure(409, "文书、分配或裁定已有更新，请核对最新内容。");
                    }
                    boolean finalizing = op == Operation.FINALIZE;
                    var work =
                            op == Operation.RESET
                                    ? AdjudicationWork.initial(state.comparison)
                                    : new AdjudicationWork(
                                                    change.range(),
                                                    change.rangeConfirmed(),
                                                    change.items(),
                                                    change.confirmed())
                                            .checked(copy, state.comparison, finalizing);
                    jdbc.update(
                            """
                            update proposition_adjudication set work=?::jsonb, version=version+1,
                                legacy_work=case when ? then null else legacy_work end,
                                finalized_at=case when ? then now() end, finalized_by=?
                            where document_id=?
                            """,
                            requests.json(work),
                            work.rangeConfirmed() || op == Operation.RESET,
                            finalizing,
                            finalizing ? actor : null,
                            id);
                    if (finalizing) publish(id, copy.version() + 1, work);
                    jdbc.update("update demo_task set revision=revision+1 where id=?", task);
                    return get(task, actor, id);
                });
    }

    private void publish(String id, long version, AdjudicationWork work) {
        jdbc.update(
                """
                insert into relation_basis(document_id,version,range_start,range_end,items)
                values (?,?,?,?,?::jsonb)
                """,
                id,
                Long.toString(version),
                work.range().start(),
                work.range().end(),
                requests.json(work.items()));
        jdbc.update(
                """
                update demo_task t set stage_open=false
                where t.id=(select task_id from document where id=?) and not exists(
                    select 1 from document d left join proposition_adjudication a on d.id=a.document_id
                    where d.task_id=t.id and not d.excluded and a.finalized_at is null
                )
                """,
                id);
    }
}
