package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Assignments.Data;
import static cn.edu.nju.annotation.Assignments.Operation;
import static cn.edu.nju.annotation.Assignments.State;
import static cn.edu.nju.annotation.Assignments.Summary;
import static cn.edu.nju.annotation.DemoTask.RELATIONS;
import static cn.edu.nju.annotation.RelationGraph.Basis;
import static cn.edu.nju.annotation.RelationGraph.Invalid;
import static cn.edu.nju.annotation.RelationGraph.Ref;
import static cn.edu.nju.annotation.RelationGraph.Row;
import static cn.edu.nju.annotation.RelationGraph.number;

import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/relations")
class Relations {
    record Copy(
            String id,
            String title,
            String text,
            boolean submitted,
            boolean canWithdraw,
            long version,
            String binding,
            Elements.Range range,
            List<Elements.Item> items,
            List<Elements.Label> labels,
            String guideVersion,
            String labelVersion,
            List<RuleCatalog.Type> types,
            List<Row> rows,
            int nextNumber,
            Map<String, String> roles,
            List<String> notices) {}

    record Change(Long version, String binding, List<Row> rows, Integer nextNumber) implements Assignments.Change {}

    record Candidates(Long version, String binding, List<Row> rows, Row partial, Integer position) {}

    record Preview(Long version, String binding, List<Row> rows, EditPlanner.Edit edit) {}

    private final Assignments assignments;

    Relations(Assignments assignments) {
        this.assignments = assignments;
    }

    @GetMapping
    List<Summary> list() {
        return assignments.list(RELATIONS);
    }

    @GetMapping("/{id}")
    Copy get(@PathVariable String id) {
        return copy(assignments.read(RELATIONS, id, false));
    }

    private Copy copy(State state) {
        var rules = state.rules();
        var data = state.data();
        var checked = new RelationGraph(new Basis(rules, data.items()), data.rows());
        return new Copy(
                state.id(),
                state.title(),
                state.text(),
                state.submitted(),
                state.submitted() && state.open(),
                state.version(),
                state.binding(),
                data.range(),
                data.items(),
                rules.entries(),
                rules.guideVersion(),
                rules.labelVersion(),
                rules.types(),
                data.rows(),
                data.nextNumber(),
                checked.roles,
                data.rows().isEmpty() ? List.of("EMPTY_RELATIONS") : List.of());
    }

    private RelationGraph base(String id, Long version, String binding, List<Row> rows) {
        var state = assignments.read(RELATIONS, id, false);
        state.check(version, binding, false);
        return new RelationGraph(new Basis(state.rules(), state.data().items()), rows);
    }

    @PostMapping("/{id}/candidates")
    List<Ref> candidates(@PathVariable String id, @RequestBody Candidates query) {
        var base = base(id, query.version, query.binding, query.rows);
        return EditPlanner.candidates(base, query.partial, query.position);
    }

    @PostMapping("/{id}/preview")
    EditPlanner.Plan preview(@PathVariable String id, @RequestBody Preview query) {
        var base = base(id, query.version, query.binding, query.rows);
        return EditPlanner.preview(base, query.edit);
    }

    @PutMapping("/{id}/draft")
    Copy save(
            @PathVariable String id,
            @RequestBody Change change,
            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.SAVE, change, key);
    }

    @PostMapping("/{id}/submit")
    Copy submit(
            @PathVariable String id,
            @RequestBody Change change,
            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.SUBMIT, change, key);
    }

    @PostMapping("/{id}/withdraw")
    Copy withdraw(
            @PathVariable String id,
            @RequestBody Change change,
            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.WITHDRAW, change, key);
    }

    private Copy write(String id, Operation op, Change change, String key) {
        return assignments.write(
                RELATIONS,
                id,
                op,
                change,
                key,
                Copy.class,
                state -> {
                    var data = state.data();
                    var graph = new RelationGraph(new Basis(state.rules(), data.items()), change.rows);
                    if (change.nextNumber == null
                            || change.nextNumber <= 0
                            || graph.rows.keySet().stream().anyMatch(rowId -> number(rowId) >= change.nextNumber)) {
                        throw new Invalid("INVALID_NUMBER", "下一关系编号须大于现有编号。", null, "nextNumber");
                    }
                    return new Data(data.range(), data.items(), change.rows, change.nextNumber);
                },
                this::copy);
    }
}
