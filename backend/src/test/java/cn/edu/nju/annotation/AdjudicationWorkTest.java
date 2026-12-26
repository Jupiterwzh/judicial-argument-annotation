package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Adjudications.Change;
import static cn.edu.nju.annotation.Adjudications.EditingBase;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Label;
import static cn.edu.nju.annotation.Elements.Range;
import static cn.edu.nju.annotation.PropositionComparison.Submission;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class AdjudicationWorkTest {
    private static final String TEXT = "甲乙丙丁";
    private static final List<Label> LABELS =
            List.of(
                    new Label("SF", "事实", null, true, true, true, false, ""),
                    new Label("SM", "规范", null, true, true, true, true, ""));
    private static final Range RANGE = new Range(0, 4);
    private static final Item COMMON = new Item("C1", 0, 1, "甲", List.of("SF"));
    private static final Item CHOICE = new Item("other", 1, 2, "乙", List.of("SF"));
    private static final Item EXTRA = new Item("new", 3, 4, "丁", List.of("SF"));
    private static final Submission FIRST = new Submission("A", RANGE, List.of(COMMON, CHOICE));
    private static final Submission SECOND =
            new Submission("B", RANGE, List.of(COMMON, new Item("b", 2, 3, "丙", List.of("SM"))));
    private static final PropositionComparison DIFF =
            PropositionComparison.compare(TEXT, LABELS, List.of(FIRST, SECOND));
    private static final List<String> ALL = List.of("G1", "G2");
    private static final List<String> SOME = List.of("G1");

    private AdjudicationWork save(List<Item> items, List<String> confirmed, EditingBase base) {
        return AdjudicationWork.fromChange(
                new Change(0L, "binding", RANGE, items, confirmed, base), DIFF, TEXT, LABELS, false);
    }

    @Test
    void onlyCandidateChoicesCanChangeBeforeCompletion() {
        assertThat(save(List.of(COMMON, CHOICE), SOME, null).items()).containsExactly(COMMON, CHOICE);
        assertThat(save(List.of(COMMON), SOME, null).items()).containsExactly(COMMON);
        var changed = new Item(COMMON.id(), 0, 1, "甲", List.of("SM"));
        for (var invalid : List.of(List.of(COMMON, EXTRA), List.of(CHOICE), List.of(changed, CHOICE))) {
            assertThatThrownBy(() -> save(invalid, SOME, null)).isInstanceOf(Assignments.Failure.class);
        }
    }

    @Test
    void validatesReopenedEditsAndClearsTheSnapshotAfterConfirmation() {
        var edited = new EditingBase(RANGE, List.of(EXTRA), ALL);
        var reopened = save(List.of(CHOICE, EXTRA), SOME, edited);
        assertThat(reopened.editingBase()).isEqualTo(edited);
        assertThat(reopened.items()).containsExactly(CHOICE, EXTRA);
        assertThatThrownBy(() -> save(List.of(CHOICE), SOME, edited)).isInstanceOf(Assignments.Failure.class);
        assertThat(save(List.of(EXTRA), ALL, edited).editingBase()).isNull();
        for (var invalid :
                List.of(
                        new EditingBase(RANGE, List.of(EXTRA), SOME),
                        new EditingBase(RANGE, List.of(EXTRA), List.of("G1", "G1")),
                        new EditingBase(new Range(0, 3), List.of(EXTRA), ALL))) {
            assertThatThrownBy(() -> save(List.of(EXTRA), SOME, invalid)).isInstanceOf(Assignments.Failure.class);
        }
    }

    @Test
    void differentSubmissionRangesWithoutGroupsAllowImmediateEditing() {
        var other = new Submission("B", new Range(0, 3), FIRST.items());
        var comparison = PropositionComparison.compare(TEXT, LABELS, List.of(FIRST, other));
        assertThat(comparison.exact()).isFalse();
        assertThat(comparison.groups()).isEmpty();
        var change = new Change(0L, "binding", RANGE, List.of(EXTRA), List.of());
        assertThat(AdjudicationWork.fromChange(change, comparison, TEXT, LABELS, true).items()).containsExactly(EXTRA);
    }
}
