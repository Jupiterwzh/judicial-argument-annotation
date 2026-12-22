package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.RuleCatalog.Definition;
import static cn.edu.nju.annotation.RuleCatalog.Slot;
import static cn.edu.nju.annotation.RuleCatalog.Type;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;

final class RelationGraph {
    record Ref(String kind, String id) {
        boolean relation() {
            return "R".equals(kind);
        }
    }

    record Row(String id, String type, List<Ref> args) {
        Row {
            if (args != null) args = Collections.unmodifiableList(new ArrayList<>(args));
        }
    }

    record Issue(String code, String message, String itemId, String path, List<String> relatedPaths) {
        Issue(String code, String message, String itemId, String path) {
            this(code, message, itemId, path, List.of());
        }
    }

    static final class Invalid extends RuntimeException {
        final List<Issue> issues;

        Invalid(List<Issue> issues) {
            super(issues.getFirst().message);
            this.issues = List.copyOf(issues);
        }

        Invalid(String code, String message, String id, String path) {
            this(List.of(new Issue(code, message, id, path)));
        }
    }

    static final class Basis {
        private final Map<String, Type> types = new HashMap<>();
        private final Map<String, Boolean> propositions = new LinkedHashMap<>();

        Basis(Definition rules, List<Item> checkedItems) {
            for (Type type : rules.types()) types.put(type.code(), type);
            for (Item item : checkedItems) {
                var label = Elements.resolve(rules.entries(), item.labels());
                if (label.proposition()) propositions.put(item.id(), label.individual());
            }
        }

        Type type(String code) {
            return types.get(code);
        }

        List<Ref> references(Collection<String> relations) {
            var refs = new ArrayList<Ref>();
            for (var id : propositions.keySet()) refs.add(new Ref("P", id));
            for (var id : relations) refs.add(new Ref("R", id));
            return refs;
        }

        boolean exists(Ref ref, Map<String, Row> rows) {
            return ref != null
                    && (ref.relation()
                            ? rows.containsKey(ref.id)
                            : "P".equals(ref.kind) && propositions.containsKey(ref.id));
        }

        boolean accepts(Slot slot, Ref ref, Map<String, Row> rows) {
            if (ref.relation()) {
                var inner = rows.get(ref.id);
                if (!slot.relations().contains(inner.type)) return false;
                return slot.individual() == null
                        || inner.args.stream()
                                .allMatch(member ->
                                        !member.relation() && slot.individual().equals(propositions.get(member.id)));
            }
            return slot.proposition()
                    && (slot.individual() == null || slot.individual().equals(propositions.get(ref.id)));
        }

        boolean validArgs(Row row, Map<String, Row> rows) {
            var type = type(row.type);
            if (row.args.size() < type.min() || type.max() != null && row.args.size() > type.max()) return false;
            for (int i = 0; i < row.args.size(); i++) {
                Ref ref = row.args.get(i);
                if (type.homogeneous() && !ref.kind.equals(row.args.getFirst().kind)
                        || !accepts(type.slot(i), ref, rows)) return false;
            }
            return true;
        }
    }

    private sealed interface Key permits Leaf, Structure {}

    private record Leaf(String id) implements Key {}

    private record Structure(String type, Collection<Key> args) implements Key {}

    final Basis basis;
    final Map<String, Row> rows;
    final Dependencies dependencies;
    final Map<String, String> roles;
    private final Map<String, Integer> positions = new HashMap<>();

    static int number(String id) {
        if (id == null || !id.matches("R[1-9][0-9]*")) return 0;
        try {
            return Integer.parseInt(id.substring(1));
        } catch (NumberFormatException ex) {
            return 0;
        }
    }

    RelationGraph(Basis basis, List<Row> input) {
        this(basis, input, null);
    }

    RelationGraph(Basis basis, List<Row> input, Function<String, String> editPath) {
        this.basis = basis;
        if (input == null) throw new Invalid("MISSING_ROWS", "缺少关系列表。", null, "rows");
        var issues = new ArrayList<Issue>();
        var index = new LinkedHashMap<String, Row>();
        for (int i = 0; i < input.size(); i++) {
            Row row = input.get(i);
            if (row == null || number(row.id) == 0 || row.args == null) {
                issues.add(new Issue("INVALID_ROW", "关系编号或参数列表无效。", null, "rows[" + i + "]"));
            } else if (index.putIfAbsent(row.id, row) != null) {
                issues.add(
                        new Issue("DUPLICATE_ID", row.id + " 编号重复。", row.id, "rows[" + i + "]", List.of(path(row.id))));
            } else {
                positions.put(row.id, i);
            }
        }
        if (!issues.isEmpty()) throw new Invalid(issues);
        rows = Collections.unmodifiableMap(index);
        dependencies = new Dependencies(rows);
        validate(editPath == null ? this::path : editPath, issues);
        if (!issues.isEmpty()) throw new Invalid(issues);
        roles = roles();
    }

    String path(String id) {
        return "rows[" + positions.get(id) + "]";
    }

    private void validate(Function<String, String> paths, List<Issue> issues) {
        var keys = new HashMap<String, Structure>();
        var sites = new HashMap<Set<Key>, String>();
        for (String id : dependencies.order()) {
            Row row = rows.get(id);
            Type type = basis.type(row.type);
            String path = paths.apply(id);
            int before = issues.size();
            if (dependencies.cyclic(id)) issues.add(new Issue("CYCLE", id + " 参与循环引用。", id, path));
            if (type == null) {
                issues.add(new Issue("UNKNOWN_TYPE", id + " 的关系类型无效。", id, path + ".type"));
            } else if (row.args.size() < type.min() || type.max() != null && row.args.size() > type.max()) {
                issues.add(new Issue("ARITY", id + " 的参数数量不符合" + type.name() + "要求。", id, path + ".args"));
            }
            var seen = new HashSet<Ref>();
            var args = new ArrayList<Key>();
            for (int i = 0; i < row.args.size(); i++) {
                Ref ref = row.args.get(i);
                String at = path + ".args[" + i + "]";
                String prefix = id + " 第 " + (i + 1) + " 个参数";
                if (!basis.exists(ref, rows)) {
                    issues.add(new Issue("MISSING_REF", prefix + "缺失或引用不存在。", id, at));
                } else if (!seen.add(ref)) {
                    issues.add(new Issue("DUPLICATE_REF", prefix + "重复引用 " + ref.id + "。", id, at));
                } else if (type != null && (!ref.relation() || keys.containsKey(ref.id))) {
                    Slot slot = type.slot(i);
                    if (!basis.accepts(slot, ref, rows)) {
                        issues.add(
                                new Issue("ARG_TYPE", prefix + " " + ref.id + " 不符合「" + slot.name() + "」要求。", id, at));
                    } else if (type.homogeneous()
                            && row.args.getFirst() != null
                            && !ref.kind.equals(row.args.getFirst().kind)) {
                        issues.add(new Issue("MIXED_ARGS", id + " 的成员不能混用命题与关系。", id, at));
                    }
                    args.add(ref.relation() ? keys.get(ref.id) : new Leaf(ref.id));
                }
            }
            if (issues.size() != before || args.size() != row.args.size()) continue;
            Set<Key> site = Set.copyOf(args);
            var key = new Structure(row.type, type.ordered() ? List.copyOf(args) : site);
            String other = sites.putIfAbsent(site, id);
            if (other == null) {
                keys.put(id, key);
            } else {
                boolean duplicate = key.equals(keys.get(other));
                String existing = "edit.row".equals(paths.apply(other)) ? id : other;
                String changed = existing.equals(id) ? other : id;
                issues.add(
                        new Issue(
                                duplicate ? "DUPLICATE" : "SITE_CONFLICT",
                                changed + " 与 " + existing + (duplicate ? " 重复。" : " 参数相同，存在同址冲突。"),
                                existing,
                                paths.apply(changed),
                                List.of(paths.apply(existing))));
            }
        }
    }

    private Map<String, String> roles() {
        var reasons = new HashSet<String>();
        var conclusions = new HashSet<String>();
        var expanded = new HashSet<String>();
        var pending = new ArrayDeque<Ref>();
        for (Row row : rows.values()) {
            if (basis.type(row.type).supporting()) {
                pending.add(row.args.getFirst());
                conclusions.add(row.args.getLast().id);
            }
        }
        while (!pending.isEmpty()) {
            Ref ref = pending.remove();
            if (!ref.relation()) reasons.add(ref.id);
            else if (expanded.add(ref.id)) pending.addAll(rows.get(ref.id).args);
        }
        var result = new HashMap<String, String>();
        for (var id : reasons) result.put(id, conclusions.contains(id) ? "子结论" : "前提");
        for (var id : conclusions) result.putIfAbsent(id, "结论");
        return Map.copyOf(result);
    }
}
