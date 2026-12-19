package cn.edu.nju.annotation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

import static cn.edu.nju.annotation.DemoTask.*;
import static cn.edu.nju.annotation.Elements.*;

@RestController
@RequestMapping("/api/documents")
class Documents {
    record Summary(String id, String title, boolean submitted) {}
    record Copy(String id, String title, String text, boolean submitted, boolean canWithdraw,
                long version, String binding, Range range, List<Item> items, List<Label> labels) {}
    record Change(Long version, String binding, Range range, List<Item> items) {}
    record State(Copy copy, boolean open) {}
    record Problem(String message, List<Issue> issues) {}
    record Receipt(String digest, Copy result) {}
    enum Operation { SAVE, SUBMIT, WITHDRAW }

    private static final String ASSIGNED = """
            from document d join assignment a on d.id = a.document_id
            join demo_task t on d.task_id = t.id
            where a.actor = ? and t.id = ? and a.assigned and not d.excluded
            """;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final LabelCatalog.Definition rules;

    Documents(JdbcTemplate jdbc, ObjectMapper mapper, LabelCatalog catalog) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.rules = catalog.current;
    }

    @GetMapping
    List<Summary> list() {
        return jdbc.query("select d.id, title, submitted " + ASSIGNED + " order by d.id",
                (rs, i) -> new Summary(rs.getString(1), rs.getString(2), rs.getBoolean(3)), ACTOR, TASK);
    }

    @GetMapping("/{id}")
    Copy get(@PathVariable String id) {
        return read(id, false).copy;
    }

    private State read(String id, boolean lock) {
        String sql = """
                select d.title, d.body, a.submitted, a.version, t.stage_open, a.range_start, a.range_end,
                       a.items, d.body_version, t.guide_version, t.label_version, a.generation
                """ + ASSIGNED + " and d.id = ?" + (lock ? " for update of d, a" : "");
        var states = jdbc.query(sql, (rs, i) -> {
            if (!rules.guideVersion().equals(rs.getString("guide_version"))
                    || !rules.labelVersion().equals(rs.getString("label_version"))) {
                throw new Failure(409, "当前规范与任务绑定的指南和标签体系版本不匹配。");
            }
            boolean submitted = rs.getBoolean("submitted");
            boolean open = rs.getBoolean("stage_open");
            var binding = String.join("/", TASK, id, ACTOR, rs.getString("body_version"),
                    rs.getString("guide_version"), rs.getString("label_version"), rs.getString("generation"));
            return new State(new Copy(id, rs.getString("title"), rs.getString("body"), submitted,
                    submitted && open, rs.getLong("version"), binding,
                    new Range(rs.getInt("range_start"), rs.getInt("range_end")),
                    decode(rs.getString("items"), new TypeReference<>() {}), rules.entries()), open);
        }, ACTOR, TASK, id);
        if (states.isEmpty()) throw new Failure(403, "该文书未分配给你或已被排除。");
        return states.getFirst();
    }

    @Transactional
    @PutMapping("/{id}/draft")
    public Copy save(@PathVariable String id, @RequestBody Change change,
                     @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.SAVE, change, key);
    }

    @Transactional
    @PostMapping("/{id}/submit")
    public Copy submit(@PathVariable String id, @RequestBody Change change,
                       @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.SUBMIT, change, key);
    }

    @Transactional
    @PostMapping("/{id}/withdraw")
    public Copy withdraw(@PathVariable String id, @RequestBody Change change,
                         @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.WITHDRAW, change, key);
    }

    private Copy write(String id, Operation op, Change change, String key) {
        jdbc.queryForObject("select id from demo_task where id = ? for update", String.class, TASK);
        State state = read(id, true);
        Copy copy = state.copy;
        String digest = digest(json(List.of(id, op, change)));
        if (key != null) {
            if (key.isBlank() || key.length() > 128) throw new Failure(400, "请求键无效。");
            var receipts = jdbc.query("select digest, result from receipt where actor = ? and request_key = ?",
                    (rs, i) -> new Receipt(rs.getString(1), decode(rs.getString(2), new TypeReference<>() {})),
                    ACTOR, key);
            if (!receipts.isEmpty()) {
                var prior = receipts.getFirst();
                if (!prior.digest.equals(digest)) throw new Failure(409, "请求键已用于另一项操作。");
                return prior.result;
            }
        }
        if (!state.open) throw new Failure(409, "命题标注阶段已结束。");
        if (!Objects.equals(change.version, copy.version) || !copy.binding.equals(change.binding)) {
            throw stale();
        }
        boolean withdrawing = op == Operation.WITHDRAW;
        if (copy.submitted != withdrawing) {
            throw new Failure(409, copy.submitted ? "已提交，请先撤回再编辑。" : "暂无可撤回的提交。");
        }
        boolean submitting = op == Operation.SUBMIT;
        Range range = withdrawing ? copy.range : change.range;
        List<Item> items = withdrawing ? copy.items : change.items;
        if (!withdrawing) {
            var issues = Elements.check(copy.labels, copy.text, range, items, submitting);
            if (!issues.isEmpty()) throw new Failure(422, issues.getFirst().message(), issues);
        }
        int updated = jdbc.update("""
                update assignment set range_start=?, range_end=?, items=?::jsonb,
                       submitted=?, version=version+1 where document_id=? and actor=? and version=?
                """, range.start(), range.end(), json(items), submitting, id, ACTOR, copy.version);
        if (updated != 1) throw stale();
        jdbc.update("update demo_task set revision = revision + 1 where id = ?", TASK);
        Copy result = get(id);
        if (key != null) {
            jdbc.update("insert into receipt(actor,request_key,digest,result) values (?,?,?,?::jsonb)",
                    ACTOR, key, digest, json(result));
        }
        return result;
    }

    private Failure stale() {
        return new Failure(409, "文书、分配或标注已有更新，请核对最新内容。");
    }

    private static String digest(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private <T> T decode(String value, TypeReference<T> type) {
        try {
            return mapper.readValue(value, type);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static class Failure extends RuntimeException {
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

    @ExceptionHandler(Failure.class)
    ResponseEntity<Problem> failure(Failure e) {
        return ResponseEntity.status(e.status).body(new Problem(e.getMessage(), e.issues));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Problem> malformed() {
        return ResponseEntity.badRequest().body(new Problem("请求内容格式错误。", List.of()));
    }
}
