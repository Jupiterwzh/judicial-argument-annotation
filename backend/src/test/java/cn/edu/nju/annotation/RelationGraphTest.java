package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.EditPlanner.Edit;
import static cn.edu.nju.annotation.EditPlanner.candidates;
import static cn.edu.nju.annotation.EditPlanner.preview;
import static cn.edu.nju.annotation.RelationGraph.Basis;
import static cn.edu.nju.annotation.RelationGraph.Invalid;
import static cn.edu.nju.annotation.RelationGraph.Issue;
import static cn.edu.nju.annotation.RelationGraph.Ref;
import static cn.edu.nju.annotation.RelationGraph.Row;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

class RelationGraphTest {
    private final RuleCatalog.Definition rules;
    private final List<Elements.Item> items = new ArrayList<>();
    private final Basis basis;

    RelationGraphTest() throws IOException {
        rules = new RuleCatalog(new ObjectMapper()).current;
        int i = 0;
        for (var code : "GM-L GM-L GF SM-C SF SM SF SF SM SF SF SM SM IS Non".split(" ")) {
            var path =
                    switch (code) {
                        case "GM-L" -> List.of("GM", code);
                        case "SM-C" -> List.of("SM", code);
                        default -> List.of(code);
                    };
            items.add(new Elements.Item("P" + (i + 1), i, i + 1, "甲", path));
            i++;
        }
        basis = new Basis(rules, items);
    }

    private static Ref ref(String id) {
        return new Ref(id.substring(0, 1), id);
    }

    static Row row(String id, String type, String... args) {
        return new Row(id, type, Arrays.stream(args).map(RelationGraphTest::ref).toList());
    }

    private RelationGraph graph(Row... rows) {
        return new RelationGraph(basis, List.of(rows));
    }

    private static List<Issue> rejected(Runnable op) {
        return catchThrowableOfType(Invalid.class, op::run).issues;
    }

    private final Row joint = row("R1", "J", "P4", "P5");
    private final Row match = row("R2", "M", "R1", "P2");
    private final Row support = row("R3", "S", "R2", "P6");

    @Test
    void followsReferencesRegardlessOfRowOrderAndDerivesRolesOnlyFromSupports() {
        var graph =
                graph(
                        support,
                        joint,
                        match,
                        row("R4", "S", "P7", "P8"),
                        row("R5", "J", "P8", "P6"),
                        row("R6", "M", "R5", "P3"),
                        row("R7", "S", "R6", "P9"),
                        row("R8", "S", "P10", "P12"),
                        row("R9", "A", "P11", "P10"),
                        row("R10", "S", "P11", "P13"),
                        row("R11", "A", "P1", "R3"),
                        row("R12", "I", "P1", "P3"));
        assertThat(graph.roles)
                .hasSize(12)
                .doesNotContainKey("P1")
                .containsEntry("P2", "前提")
                .containsEntry("P4", "前提")
                .containsEntry("P5", "前提")
                .containsEntry("P6", "子结论")
                .containsEntry("P8", "子结论")
                .containsEntry("P9", "结论");
    }

    @Test
    void permitsAddingTypesWithoutChangingTheValidatorAndRetainsOldVersions() {
        var types = new ArrayList<>(rules.types());
        types.add(
                new RuleCatalog.Type(
                        "E",
                        "举例",
                        "举出例证",
                        "support",
                        true,
                        2,
                        2,
                        false,
                        false,
                        List.of(
                                new RuleCatalog.Slot("实例", true, true, List.of()),
                                new RuleCatalog.Slot("规则", true, false, List.of())),
                        "generic",
                        "{0} 举例说明 {1}",
                        null));
        var newer = new RuleCatalog.Definition("new", "2", rules.entries(), types);
        var catalog = new RuleCatalog(List.of(rules, newer));
        assertThat(catalog.find(rules.guideVersion(), "2")).isEmpty();
        var oldBasis = new Basis(catalog.find(rules.guideVersion(), rules.labelVersion()).orElseThrow(), items);
        var newBasis = new Basis(catalog.find("new", "2").orElseThrow(), items);
        var extra = row("R1", "E", "P4", "P2");
        assertThat(rejected(() -> new RelationGraph(oldBasis, List.of(extra))))
                .extracting(Issue::code)
                .containsOnly("UNKNOWN_TYPE");
        var empty = new RelationGraph(newBasis, List.of());
        assertThat(candidates(empty, extra, 0)).contains(ref("P4")).doesNotContain(ref("P1"));
        var plan = preview(empty, new Edit("add", "R1", extra));
        assertThat(plan.rows()).containsExactly(extra);
        assertThat(plan.roles()).isEmpty();
    }

    @Test
    void rejectsInvalidTargetsAndAttributesCyclesOnlyToMembers() {
        var errors =
                rejected(() ->
                        graph(
                                row("R1", "J", "R2", "P5"),
                                match,
                                support,
                                row("R4", "S", "R4", "P4"),
                                row("R5", "S", "P14", "P15")));
        assertThat(errors.stream().filter(i -> i.code().equals("CYCLE")))
                .extracting(Issue::itemId)
                .containsExactlyInAnyOrder("R1", "R2", "R4");
        assertThat(errors.stream().filter(i -> i.code().equals("MISSING_REF")))
                .extracting(Issue::path)
                .containsExactly("rows[4].args[0]", "rows[4].args[1]");
        for (var bad :
                List.of(
                        row("R4", "M", "P1", "P4"),
                        row("R4", "M", "P4", "P5"),
                        row("R4", "J", "R2", "P6"),
                        row("R4", "I", "P5", "P5"),
                        row("R4", "I", "R2", "P4"),
                        row("R4", "S", "P4", "R2"),
                        row("R4", "A", "R2", "P6"),
                        row("R4", "A", "P5", "R1"),
                        row("R4", "J", "P5"),
                        row("R4", "S", "P1", "P2", "P3"))) {
            assertThat(rejected(() -> graph(joint, match, support, bad))).isNotEmpty();
        }
    }

    @Test
    void filtersCandidatesBySiblingsNestedJudgmentsAndTransitiveReferences() {
        var base = graph(joint, match, support, row("R4", "J", "P5", "P1"));
        assertThat(candidates(base, row("R5", "J", "P4", "P99"), 1))
                .contains(ref("P5"))
                .doesNotContain(ref("P4"), ref("R2"), ref("P14"));
        assertThat(candidates(base, row("R5", "M", "P4", "P2"), 0))
                .contains(ref("R1"), ref("P4"))
                .doesNotContain(ref("P1"), ref("R4"));
        assertThat(candidates(base, row("R1", "A", "P4", "P2"), 1)).doesNotContain(ref("R3"));
        assertThat(candidates(base, new Row("R5", "J", Arrays.asList(ref("R2"), null)), 1)).isEmpty();
        assertThat(rejected(() -> candidates(base, row("R5", "M", "P4", "P99"), 0))).isNotEmpty();
    }

    @Test
    void detectsConflictsAndRevalidatesAllParentsOnEdit() {
        var base = graph(joint, match, support);
        var conflict = rejected(() -> preview(base, new Edit("add", "R4", row("R4", "A", "P5", "P4"))));
        assertThat(conflict.getFirst().code()).isEqualTo("SITE_CONFLICT");
        assertThat(conflict.getFirst().relatedPaths()).containsExactly("base.rows[0]");
        assertThat(rejected(() -> graph(joint, row("R2", "J", "P5", "P4"))))
                .extracting(Issue::code)
                .containsOnly("DUPLICATE");
        var invalid = new Edit("replace", "R1", row("R1", "J", "P4", "P1"));
        assertThat(rejected(() -> preview(base, invalid)))
                .extracting(Issue::path)
                .containsExactly("base.rows[1].args[0]");
        assertThat(preview(base, new Edit("replace", "R1", row("R1", "J", "P4", "P5", "P8"))).review())
                .containsExactly("R2", "R3");
        var deletion = preview(base, new Edit("delete", "R1", null));
        assertThat(deletion.rows()).isEmpty();
        assertThat(deletion.cascaded()).containsExactly("R2", "R3");
        assertThat(base.rows).hasSize(3);
    }

    @Test
    void deletesOnlyInvalidParentsAndRollsBackIfReductionConflicts() {
        var base =
                graph(
                        row("R1", "M", "P4", "P1"),
                        row("R2", "M", "P5", "P2"),
                        row("R3", "M", "P8", "P3"),
                        row("R4", "J", "R1", "R2", "R3"),
                        row("R5", "S", "R4", "P6"));
        var deletion = new Edit("delete", "R1", null);
        var plan = preview(base, deletion);
        assertThat(plan.review()).containsExactly("R4", "R5");
        assertThat(plan.cascaded()).isEmpty();
        assertThat(plan.rows()).contains(row("R4", "J", "R2", "R3"));
        var extra = new ArrayList<>(base.rows.values());
        extra.add(row("R6", "J", "R3", "R2"));
        var conflicting = new RelationGraph(basis, extra);
        assertThat(rejected(() -> preview(conflicting, deletion))).extracting(Issue::code).containsOnly("DUPLICATE");
        assertThat(conflicting.rows.values()).containsExactlyElementsOf(extra);
    }
}
