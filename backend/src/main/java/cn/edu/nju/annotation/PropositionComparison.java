package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Label;
import static cn.edu.nju.annotation.Elements.Range;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;

record PropositionComparison(Range range, List<Item> common, List<Group> groups, boolean exact) {
    record Submission(String source, Range range, List<Item> items) {}

    record Candidate(Item item, List<String> sources) {}

    record Group(String id, List<Candidate> candidates) {}

    private record Key(int start, int end, List<String> labels) {
        Key(Item item) {
            this(item.start(), item.end(), item.labels());
        }
    }

    List<Item> outsideCandidates(List<Item> items) {
        var keys = new HashSet<Key>();
        for (var group : groups) {
            for (var candidate : group.candidates) keys.add(new Key(candidate.item));
        }
        return items.stream()
                .filter(item -> !keys.contains(new Key(item)))
                .sorted(Comparator.comparingInt(Item::start))
                .toList();
    }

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
                var key = new Key(item);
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
        int start = submissions.stream().mapToInt(s -> s.range.start()).min().orElseThrow();
        int stop = submissions.stream().mapToInt(s -> s.range.end()).max().orElseThrow();
        var range = new Range(start, stop);
        boolean exact = groups.isEmpty() && submissions.stream().allMatch(s -> s.range.equals(range));
        return new PropositionComparison(range, common, groups, exact);
    }
}
