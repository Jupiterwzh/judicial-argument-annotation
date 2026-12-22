package cn.edu.nju.annotation;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;

final class Elements {
    record Range(Integer start, Integer end) {
        boolean inside(int low, int high) {
            return start != null && end != null && start >= low && start < end && end <= high;
        }
    }

    record Item(String id, Integer start, Integer end, String text, List<String> labels) {}

    record Label(
            String code,
            String name,
            String parent,
            boolean terminal,
            boolean proposition,
            Boolean individual,
            Boolean normative,
            String description) {}

    record Issue(String message, String itemId) {}

    static Label resolve(List<Label> labels, List<String> path) {
        String parent = null;
        Label current = null;
        for (String code : path) {
            current = labels.stream().filter(label -> label.code.equals(code)).findFirst().orElse(null);
            if (current == null || !Objects.equals(current.parent, parent)) return null;
            parent = code;
        }
        return current;
    }

    static List<Issue> check(List<Label> labels, String text, Range range, List<Item> items, boolean submitting) {
        int[] points = text.codePoints().toArray();
        if (range == null || !range.inside(0, points.length)) {
            return List.of(new Issue("请在全文内选择连续的裁判理由。", null));
        }
        if (items == null || items.stream().anyMatch(Objects::isNull)) {
            return List.of(new Issue("缺少标注条目。", null));
        }
        var issues = new ArrayList<Issue>();
        var ids = new HashSet<String>();
        var validSpans = new ArrayList<Item>();
        boolean proposition = false;
        for (Item item : items) {
            if (item.id == null || item.id.isBlank() || item.id.contains("\0") || !ids.add(item.id)) {
                issues.add(new Issue("标注标识为空、无效或重复。", item.id));
            }
            if (!new Range(item.start, item.end).inside(range.start, range.end)) {
                issues.add(new Issue("片段为空或超出裁判理由范围。", item.id));
            } else {
                validSpans.add(item);
                if (!new String(points, item.start, item.end - item.start).equals(item.text)) {
                    issues.add(new Issue("片段内容与原文不符。", item.id));
                }
            }
            Label label = item.labels == null ? null : resolve(labels, item.labels);
            if (item.labels == null || label == null && !item.labels.isEmpty()) {
                issues.add(new Issue("标签路径无效。", item.id));
            } else if (submitting && (label == null || !label.terminal())) {
                issues.add(new Issue("请补全标签。", item.id));
            } else if (label != null && label.proposition()) {
                proposition = true;
            }
        }
        validSpans.sort(Comparator.comparingInt(Item::start));
        Item previous = null;
        for (Item item : validSpans) {
            if (previous != null && item.start < previous.end) {
                issues.add(new Issue("片段与「" + previous.text + "」重叠。", item.id));
            }
            if (previous == null || item.end > previous.end) previous = item;
        }
        if (submitting && !proposition && issues.isEmpty()) {
            issues.add(new Issue("提交前请至少标注一条命题。", null));
        }
        return issues;
    }
}
