package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Label;
import static cn.edu.nju.annotation.Elements.Range;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;

record PropositionComparison(List<Range> ranges, List<Item> common, List<Group> groups, boolean exact) {
    record Submission(String source, Range range, List<Item> items) {}

    record Candidate(Item item, List<String> sources) {}

    record Group(String id, List<Candidate> candidates) {}

    private record Key(int start, int end, List<String> labels) {}

    static PropositionComparison compare(String text, List<Label> labels, List<Submission> submissions) {
        if (submissions.size() < 2) throw new IllegalArgumentException("至少需要两份提交。");
        var sources = new HashSet<String>();
        var buckets = new LinkedHashMap<Key, Candidate>();
        for (var submission : submissions) {
            if (submission.source == null || submission.source.isBlank() || !sources.add(submission.source)) {
                throw new IllegalArgumentException("提交来源为空或重复。");
            }
            var issues = Elements.check(labels, text, submission.range, submission.items, true);
            if (!issues.isEmpty()) throw new IllegalArgumentException(issues.getFirst().message());
            for (var item : submission.items) {
                var key = new Key(item.start(), item.end(), item.labels());
                var candidate =
                        buckets.computeIfAbsent(
                                key,
                                k -> {
                                    var copy =
                                            new Item("C" + (buckets.size() + 1), k.start, k.end, item.text(), k.labels);
                                    return new Candidate(copy, new ArrayList<>());
                                });
                candidate.sources.add(submission.source);
            }
        }
        var common = new ArrayList<Item>();
        var groups = new ArrayList<Group>();
        int end = 0;
        var ordered = new ArrayList<>(buckets.values());
        ordered.sort(Comparator.comparingInt(c -> c.item.start()));
        for (var candidate : ordered) {
            if (candidate.sources.size() == submissions.size()) {
                common.add(candidate.item);
                continue;
            }
            if (candidate.item.start() >= end) {
                groups.add(new Group("G" + (groups.size() + 1), new ArrayList<>()));
            }
            groups.getLast().candidates.add(candidate);
            end = Math.max(end, candidate.item.end());
        }
        var ranges = submissions.stream().map(Submission::range).toList();
        boolean exact = groups.isEmpty() && ranges.stream().allMatch(ranges.getFirst()::equals);
        return new PropositionComparison(union(ranges), common, groups, exact);
    }

    static List<Range> union(List<Range> ranges) {
        var result = new ArrayList<Range>();
        for (var range : ranges.stream().sorted(Comparator.comparingInt(Range::start)).toList()) {
            if (result.isEmpty() || result.getLast().end() < range.start()) {
                result.add(range);
            } else {
                var previous = result.removeLast();
                result.add(new Range(previous.start(), Math.max(previous.end(), range.end())));
            }
        }
        return result;
    }
}
