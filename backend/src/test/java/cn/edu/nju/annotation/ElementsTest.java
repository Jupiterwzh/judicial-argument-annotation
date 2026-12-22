package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Label;
import static cn.edu.nju.annotation.Elements.Range;
import static cn.edu.nju.annotation.Elements.check;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

class ElementsTest {
    private final List<Label> labels;

    ElementsTest() throws java.io.IOException {
        labels = new RuleCatalog(new com.fasterxml.jackson.databind.ObjectMapper()).current.entries();
    }

    @Test
    void acceptsAdditionalLevelFromTheCatalog() {
        var expanded = new java.util.ArrayList<>(labels);
        expanded.add(new Label("EX", "额外子类", "SM-C", true, true, true, true, "用于测试第三级路径"));
        var rules = new RuleCatalog.Definition("1", "2", expanded, List.of());
        var items = List.of(new Item("a", 1, 2, "𠮷", List.of("SM", "SM-C", "EX")));
        assertThat(check(rules.entries(), TEXT, range, items, true)).isEmpty();
        assertThat(check(labels, TEXT, range, items, false)).isNotEmpty();
    }

    private static final String TEXT = "甲𠮷乙";
    private final Range range = new Range(1, 3);
    private final Item first = new Item("a", 1, 2, "𠮷", List.of("SM"));
    private final Item second = new Item("b", 2, 3, "乙", List.of("GM", "GM-L"));

    @Test
    void validatesCodePointsAdjacentSpansAndLabelPrefixes() {
        assertThat(check(labels, TEXT, range, List.of(second, first), true)).isEmpty();
        for (var path : List.of(List.<String>of(), List.of("GM"), List.of("IS"), List.of("Non"))) {
            var items = List.of(new Item("a", 1, 2, "𠮷", path));
            assertThat(check(labels, TEXT, range, items, false)).isEmpty();
            assertThat(check(labels, TEXT, range, items, true)).isNotEmpty();
        }
        assertThat(check(labels, TEXT, range, List.of(), false)).isEmpty();
        assertThat(check(labels, TEXT, range, List.of(), true)).isNotEmpty();
    }

    @Test
    void invalidDraftNeverPasses() {
        for (Item invalid :
                List.of(
                        new Item("a", 2, 3, "乙", List.of()),
                        new Item("b", 1, 3, "𠮷乙", List.of()),
                        new Item("b", 0, 1, "甲", List.of()),
                        new Item("b", 2, 2, "", List.of()),
                        new Item("b", 2, 3, "甲", List.of()),
                        new Item("b", 2, 3, "乙", List.of("GM-L")),
                        new Item("b", 2, 3, "乙", List.of("GM", "SM-C")))) {
            assertThat(check(labels, TEXT, range, List.of(first, invalid), false)).isNotEmpty();
        }
    }
}
