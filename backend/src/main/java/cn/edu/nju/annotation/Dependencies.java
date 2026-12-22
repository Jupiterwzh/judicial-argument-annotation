package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.RelationGraph.Row;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 同时用于引用校验和沿反向依赖查找编辑影响。 */
final class Dependencies {
    private final Map<String, List<String>> parents = new HashMap<>();
    private final List<String> order = new ArrayList<>();
    private final Set<String> cycles = new HashSet<>();

    Dependencies(Map<String, Row> rows) {
        var children = new HashMap<String, List<String>>();
        for (var row : rows.values()) {
            for (var ref : row.args()) {
                if (ref != null && ref.relation() && rows.containsKey(ref.id())) {
                    children.computeIfAbsent(row.id(), k -> new ArrayList<>()).add(ref.id());
                    parents.computeIfAbsent(ref.id(), k -> new ArrayList<>()).add(row.id());
                    if (ref.id().equals(row.id())) cycles.add(row.id());
                }
            }
        }

        // 未校验的输入可能含任意深的环，求强连通分量时不能依赖 Java 调用栈。
        var visited = new HashSet<String>();
        for (String id : rows.keySet()) {
            traverse(id, children, visited, order);
        }
        visited.clear();
        for (String id : order.reversed()) {
            var group = new ArrayList<String>();
            traverse(id, parents, visited, group);
            if (group.size() > 1) cycles.addAll(group);
        }
    }

    private static void traverse(
            String start, Map<String, List<String>> edges, Set<String> visited, Collection<String> result) {
        record Visit(String id, boolean exiting) {}
        var stack = new ArrayDeque<Visit>();
        stack.push(new Visit(start, false));
        while (!stack.isEmpty()) {
            Visit visit = stack.pop();
            if (visit.exiting) {
                result.add(visit.id);
            } else if (visited.add(visit.id)) {
                stack.push(new Visit(visit.id, true));
                for (String next : edges.getOrDefault(visit.id, List.of())) {
                    stack.push(new Visit(next, false));
                }
            }
        }
    }

    List<String> order() {
        return List.copyOf(order);
    }

    boolean cyclic(String id) {
        return cycles.contains(id);
    }

    Set<String> affected(String id) {
        var result = new HashSet<String>();
        traverse(id, parents, result, new ArrayList<>());
        result.remove(id);
        return result;
    }
}
