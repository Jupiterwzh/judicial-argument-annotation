package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.AdjudicationService.Operation;
import static cn.edu.nju.annotation.DemoTask.ACTOR;
import static cn.edu.nju.annotation.DemoTask.ADJUDICATION;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/adjudications")
class Adjudications {
    record Copy(
            String id,
            String title,
            String text,
            boolean submitted,
            long version,
            String binding,
            List<Elements.Label> labels,
            List<PropositionComparison.Submission> submissions,
            List<PropositionComparison.Group> groups,
            Range range,
            boolean legacyCoverage,
            List<Item> items,
            List<String> confirmed,
            EditingBase editingBase) {}

    record EditingBase(Range range, List<Item> items, List<String> confirmed) {}

    @JsonIgnoreProperties("rangeConfirmed")
    record Change(
            Long version,
            String binding,
            Range range,
            List<Item> items,
            List<String> confirmed,
            @JsonInclude(JsonInclude.Include.NON_NULL) EditingBase editingBase) {
        Change(Long version, String binding, Range range, List<Item> items, List<String> confirmed) {
            this(version, binding, range, items, confirmed, null);
        }
    }

    private final AdjudicationService service;

    Adjudications(AdjudicationService service) {
        this.service = service;
    }

    @GetMapping
    List<Assignments.Summary> list() {
        return service.list(ADJUDICATION, ACTOR);
    }

    @GetMapping("/{id}")
    Copy get(@PathVariable String id) {
        return service.get(ADJUDICATION, ACTOR, id);
    }

    @PutMapping("/{id}/draft")
    Copy save(
            @PathVariable String id,
            @RequestBody Change change,
            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return service.write(ADJUDICATION, ACTOR, id, Operation.SAVE, change, key);
    }

    @PostMapping("/{id}/reset")
    Copy reset(
            @PathVariable String id,
            @RequestBody Change change,
            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return service.write(ADJUDICATION, ACTOR, id, Operation.RESET, change, key);
    }

    @PostMapping("/{id}/finalize")
    Copy finish(
            @PathVariable String id,
            @RequestBody Change change,
            @RequestHeader(value = "Idempotency-Key", required = false) String key) {
        return service.write(ADJUDICATION, ACTOR, id, Operation.FINALIZE, change, key);
    }
}
