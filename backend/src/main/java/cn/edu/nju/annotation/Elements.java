package cn.edu.nju.annotation;

import java.util.*;

final class Elements {
    record Range(Integer start, Integer end) {
        boolean inside(int low, int high) {
            return start != null && end != null && start >= low && start < end && end <= high;
        }
    }

    record Item(String id, Integer start, Integer end, String text, List<String> labels) {}
    record Label(String code, String name, String parent, boolean terminal, boolean proposition,
                 Boolean individual, Boolean normative) {}
    record Issue(String message, String itemId) {}

    static final List<Label> LABELS = List.of(
            new Label("SF", "个别事实判断", null, true, true, true, false),
            new Label("GF", "一般事实判断", null, true, true, false, false),
            new Label("SM", "个别规范判断", null, true, true, true, true),
            new Label("GM", "一般规范判断", null, false, true, false, true),
            new Label("IS", "争议焦点", null, true, false, null, null),
            new Label("Non", "非论证成分", null, true, false, null, null),
            new Label("SM-C", "合同及合同解释", "SM", true, true, true, true),
            new Label("GM-L", "法律条文", "GM", true, true, false, true),
            new Label("GM-I", "法律解释", "GM", true, true, false, true),
            new Label("GM-U", "习惯与行业惯例", "GM", true, true, false, true),
            new Label("GM-M", "道德与价值观念", "GM", true, true, false, true),
            new Label("GM-O", "其他规范判断", "GM", true, true, false, true));

    private static Label resolve(List<String> path) {
        String parent = null;
        Label current = null;
        for (String code : path) {
            current = LABELS.stream().filter(label -> label.code.equals(code)).findFirst().orElse(null);
            if (current == null || !Objects.equals(current.parent, parent)) return null;
            parent = code;
        }
        return current;
    }

    static List<Issue> check(String text, Range range, List<Item> items, boolean submitting) {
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
            Label label = item.labels == null ? null : resolve(item.labels);
            if (item.labels == null || label == null && !item.labels.isEmpty()) {
                issues.add(new Issue("标签路径无效。", item.id));
            } else if (submitting && (label == null || !label.terminal)) {
                issues.add(new Issue("请补全标签。", item.id));
            } else if (label != null && label.proposition) {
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
