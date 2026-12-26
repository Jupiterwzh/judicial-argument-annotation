package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Adjudications.Change;
import static cn.edu.nju.annotation.Adjudications.EditingBase;
import static cn.edu.nju.annotation.Assignments.Failure;
import static cn.edu.nju.annotation.Elements.Issue;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Label;
import static cn.edu.nju.annotation.Elements.Range;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;

@JsonInclude(JsonInclude.Include.NON_NULL)
record AdjudicationWork(
        Range range, List<Item> items, List<String> confirmed, EditingBase editingBase, List<Item> legacyItems) {
    static AdjudicationWork initial(PropositionComparison comparison) {
        return new AdjudicationWork(comparison.range(), comparison.common(), List.of(), null, null);
    }

    AdjudicationWork apply(
            Change change, PropositionComparison comparison, String text, List<Label> labels, boolean finalizing) {
        boolean complete = allConfirmed(comparison, change.confirmed());
        var issues = new ArrayList<>(Elements.check(labels, text, change.range(), change.items(), finalizing));
        if (finalizing && !complete) issues.add(new Issue("请处理并确认全部分歧。", null));
        if (!issues.isEmpty()) throw new Failure(422, issues.getFirst().message(), issues);
        var next = change.items().stream().sorted(Comparator.comparingInt(Item::start)).toList();
        var legacy = finalizing ? null : originalEdits(comparison);
        EditingBase base = complete ? null : change.editingBase();
        if (!complete) {
            var fixed = comparison.outsideCandidates(next);
            if (base != null) {
                if (!allConfirmed(comparison, base.confirmed())) throw new Failure(422, "改判前须已确认全部分歧。");
                var errors = Elements.check(labels, text, base.range(), base.items(), false);
                if (!errors.isEmpty()) throw new Failure(422, "改判前的编辑结果无效。", errors);
                if (!fixed.equals(comparison.outsideCandidates(base.items()))) throw restricted();
            } else if (!fixed.equals(comparison.common()) && !fixed.equals(legacy)) {
                throw restricted();
            }
        }
        return new AdjudicationWork(change.range(), next, change.confirmed(), base, legacy);
    }

    // 旧副本可在分歧未确认时包含手工编辑，保存后仍允许撤销回该状态。
    private List<Item> originalEdits(PropositionComparison comparison) {
        if (legacyItems != null || editingBase != null || confirmed.size() == comparison.groups().size())
            return legacyItems;
        var fixed = comparison.outsideCandidates(items);
        return fixed.equals(comparison.common()) ? null : fixed;
    }

    private static boolean allConfirmed(PropositionComparison comparison, List<String> ids) {
        var pending = new HashSet<String>();
        for (var group : comparison.groups()) pending.add(group.id());
        if (ids == null || ids.stream().anyMatch(id -> !pending.remove(id))) {
            throw new Failure(422, "分歧组不存在或重复确认。");
        }
        return pending.isEmpty();
    }

    private static Failure restricted() {
        return new Failure(422, "请先确认全部分歧，再编辑裁定结果。");
    }
}
