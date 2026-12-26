package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Assignments.Failure;
import static cn.edu.nju.annotation.Elements.Issue;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;

record AdjudicationWork(Range range, boolean rangeConfirmed, List<Item> items, List<String> confirmed) {
    static AdjudicationWork initial(PropositionComparison comparison) {
        return new AdjudicationWork(comparison.range(), comparison.exact(), comparison.common(), List.of());
    }

    AdjudicationWork checked(Adjudications.Copy previous, PropositionComparison comparison, boolean finalizing) {
        var text = previous.text();
        int length = text.codePointCount(0, text.length());
        if (range == null || !range.inside(0, length)) {
            throw new Failure(422, "请在全文内选择裁判理由。");
        }
        var pending = new HashSet<String>();
        for (var group : comparison.groups()) pending.add(group.id());
        if (confirmed == null || confirmed.stream().anyMatch(id -> !pending.remove(id))) {
            throw new Failure(422, "分歧组不存在或重复确认。");
        }
        boolean unchanged =
                range.equals(previous.range())
                        && confirmed.equals(previous.confirmed())
                        && previous.items().equals(items);
        if (!rangeConfirmed && !unchanged && (!confirmed.isEmpty() || !comparison.common().equals(items))) {
            throw new Failure(422, "请重新确认裁判理由范围，再保存标注条目和裁定决定。");
        }
        var issues = new ArrayList<Issue>();
        if (finalizing) {
            if (!rangeConfirmed) issues.add(new Issue("请确认裁判理由范围。", null));
            if (!pending.isEmpty()) issues.add(new Issue("请处理并确认全部分歧。", null));
        }
        issues.addAll(
                Elements.check(previous.labels(), text, finalizing ? range : new Range(0, length), items, finalizing));
        if (!issues.isEmpty()) throw new Failure(422, issues.getFirst().message(), issues);
        return new AdjudicationWork(
                range, rangeConfirmed, items.stream().sorted(Comparator.comparingInt(Item::start)).toList(), confirmed);
    }
}
