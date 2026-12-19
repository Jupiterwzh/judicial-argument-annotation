package cn.edu.nju.annotation;

import org.junit.jupiter.api.Test;

import java.util.List;

import static cn.edu.nju.annotation.Elements.*;
import static org.assertj.core.api.Assertions.assertThat;

class ElementsTest {
    private final String text = "甲𠮷乙";
    private final Range range = new Range(1, 3);
    private final Item first = new Item("a", 1, 2, "𠮷", List.of("SM"));
    private final Item second = new Item("b", 2, 3, "乙", List.of("GM", "GM-L"));

    @Test
    void validatesCodePointsAdjacentSpansAndLabelPrefixes() {
        assertThat(check(text, range, List.of(second, first), true)).isEmpty();
        for (var path : List.of(List.<String>of(), List.of("GM"), List.of("IS"), List.of("Non"))) {
            var items = List.of(new Item("a", 1, 2, "𠮷", path));
            assertThat(check(text, range, items, false)).isEmpty();
            assertThat(check(text, range, items, true)).isNotEmpty();
        }
        assertThat(check(text, range, List.of(), false)).isEmpty();
        assertThat(check(text, range, List.of(), true)).isNotEmpty();
    }

    @Test
    void invalidDraftNeverPasses() {
        for (Item invalid : List.of(
                new Item("a", 2, 3, "乙", List.of()),
                new Item("b", 1, 3, "𠮷乙", List.of()),
                new Item("b", 0, 1, "甲", List.of()),
                new Item("b", 2, 2, "", List.of()),
                new Item("b", 2, 3, "甲", List.of()),
                new Item("b", 2, 3, "乙", List.of("GM-L")),
                new Item("b", 2, 3, "乙", List.of("GM", "SM-C")))) {
            assertThat(check(text, range, List.of(first, invalid), false)).isNotEmpty();
        }
    }
}
