package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Assignments.Failure;
import static cn.edu.nju.annotation.Elements.Issue;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;

record AdjudicationWork(Range range, List<Item> items, List<String> confirmed) {
    static AdjudicationWork initial(PropositionComparison comparison) {
        return new AdjudicationWork(comparison.range(), comparison.common(), List.of());
    }

    AdjudicationWork checked(Adjudications.Copy previous, boolean finalizing) {
        var pending = new HashSet<String>();
        for (var group : previous.groups()) pending.add(group.id());
        if (confirmed == null || confirmed.stream().anyMatch(id -> !pending.remove(id))) {
            throw new Failure(422, "分歧组不存在或重复确认。");
        }
        var issues = new ArrayList<>(Elements.check(previous.labels(), previous.text(), range, items, finalizing));
        if (finalizing && !pending.isEmpty()) issues.add(new Issue("请处理并确认全部分歧。", null));
        if (!issues.isEmpty()) throw new Failure(422, issues.getFirst().message(), issues);
        return new AdjudicationWork(
                range, items.stream().sorted(Comparator.comparingInt(Item::start)).toList(), confirmed);
    }
}
