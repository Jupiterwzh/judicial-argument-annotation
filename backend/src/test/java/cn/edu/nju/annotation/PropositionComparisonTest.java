package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;
import static cn.edu.nju.annotation.PropositionComparison.Submission;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class PropositionComparisonTest {
    private static final String TEXT = "🌲甲乙丙丁戊己庚辛甲乙";
    private static final Range FULL = new Range(0, 11);
    private static final List<Elements.Label> LABELS =
            List.of(
                    new Elements.Label("SF", "事实", null, true, true, true, false, ""),
                    new Elements.Label("SM", "规范", null, true, true, true, true, ""));

    private Item item(String id, int start, int end, String label) {
        return new Item(id, start, end, new String(TEXT.codePoints().toArray(), start, end - start), List.of(label));
    }

    private PropositionComparison compare(Submission... inputs) {
        return PropositionComparison.compare(TEXT, LABELS, List.of(inputs));
    }

    @Test
    void matchesByPositionAndLabelRegardlessOfOrderOrIdButRequiresIdenticalCoverage() {
        var first = new Submission("甲", FULL, List.of(item("a", 1, 3, "SF"), item("b", 3, 5, "SM")));
        var reversed = List.of(item("a", 3, 5, "SM"), item("b", 1, 3, "SF"));
        var identical = compare(first, new Submission("乙", FULL, reversed));
        assertThat(identical.exact()).isTrue();
        assertThat(identical.common()).extracting(Item::start).containsExactly(1, 3);
        var shortened = compare(first, new Submission("乙", new Range(1, 9), reversed));
        assertThat(shortened.groups()).isEmpty();
        assertThat(shortened.exact()).isFalse();
        assertThatThrownBy(() -> compare(first, first)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> compare(first, new Submission("乙", FULL, List.of())))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void mergesTransitiveConflictsButSeparatesTouchingSpansAndRepeatedText() {
        var first =
                new Submission("甲", FULL, List.of(item("a", 1, 3, "SF"), item("b", 3, 5, "SM"), item("c", 5, 7, "SM")));
        var second = new Submission("乙", FULL, List.of(item("a", 1, 5, "SM"), item("b", 5, 7, "SF")));
        var third = new Submission("丙", FULL, List.of(item("a", 1, 3, "SF"), item("b", 9, 11, "SF")));
        var comparison = compare(first, second, third);
        assertThat(comparison.exact()).isFalse();
        assertThat(comparison.groups()).extracting(g -> g.candidates().size()).containsExactly(3, 2, 1);
        assertThat(comparison.groups().getFirst().candidates().getFirst().sources()).containsExactly("甲", "丙");
    }

    @Test
    void takesEarliestStartAndLatestEndIncludingUnselectedText() {
        var latest = new Submission("甲", new Range(8, 11), List.of(item("a", 9, 11, "SF")));
        var earliest = new Submission("乙", new Range(0, 3), List.of(item("b", 1, 3, "SM")));
        var middle = new Submission("丙", new Range(2, 4), List.of(item("c", 2, 4, "SF")));
        assertThat(compare(latest, earliest, middle).range()).isEqualTo(FULL);
    }
}
