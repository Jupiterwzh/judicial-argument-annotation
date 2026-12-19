package cn.edu.nju.annotation;

import org.springframework.web.bind.annotation.*;

import java.util.List;

import static cn.edu.nju.annotation.Assignments.*;
import static cn.edu.nju.annotation.DemoTask.TASK;
import static cn.edu.nju.annotation.Elements.*;

@RestController
@RequestMapping("/api/documents")
class Documents {
    record Copy(String id, String title, String text, boolean submitted, boolean canWithdraw,
                long version, String binding, Range range, List<Item> items, List<Label> labels) {}
    record Change(Long version, String binding, Range range, List<Item> items) implements Assignments.Change {}

    private final Assignments assignments;

    Documents(Assignments assignments) {
        this.assignments = assignments;
    }

    @GetMapping
    List<Summary> list() {
        return assignments.list(TASK);
    }

    @GetMapping("/{id}")
    Copy get(@PathVariable String id) {
        return copy(assignments.read(TASK, id, false));
    }

    private Copy copy(State state) {
        return new Copy(state.id(), state.title(), state.text(), state.submitted(), state.submitted() && state.open(),
                state.version(), state.binding(), state.data().range(), state.data().items(), state.rules().entries());
    }

    @PutMapping("/{id}/draft")
    Copy save(@PathVariable String id, @RequestBody Change change,
              @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.SAVE, change, key);
    }

    @PostMapping("/{id}/submit")
    Copy submit(@PathVariable String id, @RequestBody Change change,
                @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.SUBMIT, change, key);
    }

    @PostMapping("/{id}/withdraw")
    Copy withdraw(@PathVariable String id, @RequestBody Change change,
                  @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return write(id, Operation.WITHDRAW, change, key);
    }

    private Copy write(String id, Operation op, Change change, String key) {
        return assignments.write(TASK, id, op, change, key, Copy.class, state -> {
            var issues = Elements.check(state.rules().entries(), state.text(), change.range, change.items, op == Operation.SUBMIT);
            if (!issues.isEmpty()) throw new Failure(422, issues.getFirst().message(), issues);
            return new Data(change.range, change.items, List.of(), 1);
        }, this::copy);
    }
}
