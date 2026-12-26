package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Assignments.Failure;
import static cn.edu.nju.annotation.Elements.Issue;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;

record AdjudicationWork(List<Range> ranges, boolean rangeConfirmed, List<Item> items, List<String> confirmed) {
    static AdjudicationWork initial(PropositionComparison comparison) {
        return new AdjudicationWork(comparison.ranges(), comparison.exact(), comparison.common(), List.of());
    }

    AdjudicationWork checked(
            String text, List<Elements.Label> labels, PropositionComparison comparison, boolean finalizing) {
        int length = text.codePointCount(0, text.length());
        if (ranges == null || ranges.isEmpty() || ranges.stream().anyMatch(r -> r == null || !r.inside(0, length))) {
            throw new Failure(422, "请在全文内选择裁判理由。");
        }
        var normalized = PropositionComparison.union(ranges);
        var pending = new HashSet<String>();
        for (var group : comparison.groups()) pending.add(group.id());
        if (confirmed == null || confirmed.stream().anyMatch(id -> !pending.remove(id))) {
            throw new Failure(422, "分歧组不存在或重复确认。");
        }
        if (!rangeConfirmed && (!confirmed.isEmpty() || !comparison.common().equals(items))) {
            throw new Failure(422, "请先确认裁判理由范围，再处理标注条目。");
        }
        var issues = new ArrayList<Issue>();
        if (finalizing) {
            if (!rangeConfirmed) issues.add(new Issue("请确认裁判理由范围。", null));
            if (!pending.isEmpty()) issues.add(new Issue("请处理并确认全部分歧。", null));
        }
        issues.addAll(Elements.check(labels, text, new Range(0, length), items, finalizing));
        if (finalizing && items != null) {
            for (var item : items) {
                if (item == null) continue;
                var span = new Range(item.start(), item.end());
                if (span.inside(0, length) && normalized.stream().noneMatch(r -> span.inside(r.start(), r.end()))) {
                    issues.add(new Issue("片段超出裁判理由或跨越间隙。", item.id()));
                }
            }
        }
        if (!issues.isEmpty()) throw new Failure(422, issues.getFirst().message(), issues);
        return new AdjudicationWork(
                normalized,
                rangeConfirmed,
                items.stream().sorted(Comparator.comparingInt(Item::start)).toList(),
                confirmed);
    }
}
