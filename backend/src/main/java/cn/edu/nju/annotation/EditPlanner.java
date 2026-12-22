package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.RelationGraph.Invalid;
import static cn.edu.nju.annotation.RelationGraph.Ref;
import static cn.edu.nju.annotation.RelationGraph.Row;
import static cn.edu.nju.annotation.RelationGraph.number;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

final class EditPlanner {
    record Edit(String action, String id, Row row) {}

    record Plan(List<Row> rows, Map<String, String> roles, List<String> cascaded, List<String> review) {}

    static List<Ref> candidates(RelationGraph base, Row partial, Integer position) {
        if (partial == null
                || number(partial.id()) == 0
                || partial.args() == null
                || base.basis.type(partial.type()) == null) {
            throw new Invalid("INVALID_PARTIAL", "请核对关系编号、类型与参数。", null, "partial");
        }
        var type = base.basis.type(partial.type());
        if (position == null
                || position < 0
                || position >= partial.args().size()
                || type.max() != null && position >= type.max()) {
            throw new Invalid("INVALID_POSITION", "参数位置无效。", partial.id(), "position");
        }
        var selected = new HashSet<Ref>();
        for (int i = 0; i < partial.args().size(); i++) {
            var ref = partial.args().get(i);
            if (position == i || ref == null) continue;
            if (!base.basis.exists(ref, base.rows)) {
                throw new Invalid("MISSING_REF", "所选参数不存在。", partial.id(), "partial.args[" + i + "]");
            }
            selected.add(ref);
        }
        var blocked = base.dependencies.affected(partial.id());
        blocked.add(partial.id());
        return base.basis.references(base.rows.keySet()).stream()
                .filter(ref -> !selected.contains(ref) && !(ref.relation() && blocked.contains(ref.id())))
                .filter(ref -> !type.homogeneous() || selected.stream().allMatch(s -> s.kind().equals(ref.kind())))
                .filter(ref -> base.basis.accepts(type.slot(position), ref, base.rows))
                .toList();
    }

    static Plan preview(RelationGraph base, Edit edit) {
        if (edit == null
                || number(edit.id) == 0
                || edit.action == null
                || !Set.of("add", "replace", "delete").contains(edit.action)) {
            throw new Invalid("INVALID_EDIT", "操作或关系编号无效。", null, "edit");
        }
        boolean add = edit.action.equals("add");
        boolean delete = edit.action.equals("delete");
        if (add == base.rows.containsKey(edit.id)) {
            if (add) throw new Invalid("DUPLICATE_ID", edit.id + " 编号已占用。", edit.id, "edit.id");
            throw new Invalid("MISSING_TARGET", edit.id + " 不存在。", edit.id, "edit.id");
        }
        var rows = new LinkedHashMap<>(base.rows);
        var affected = base.dependencies.affected(edit.id);
        var cascaded = new ArrayList<String>();
        var review = new ArrayList<String>();
        if (!delete) {
            if (edit.row == null || !edit.id.equals(edit.row.id())) {
                throw new Invalid("INVALID_EDIT", "请核对编辑目标编号。", edit.id, "edit.row");
            }
            rows.put(edit.id, edit.row);
        } else {
            rows.remove(edit.id);
        }
        for (String id : base.dependencies.order()) {
            if (!affected.contains(id)) continue;
            if (delete) {
                Row original = rows.get(id);
                var args =
                        original.args().stream().filter(ref -> !ref.relation() || rows.containsKey(ref.id())).toList();
                var reduced = new Row(id, original.type(), args);
                if (!base.basis.validArgs(reduced, rows)) {
                    rows.remove(id);
                    cascaded.add(id);
                    continue;
                }
                rows.put(id, reduced);
            }
            review.add(id);
        }
        var result = List.copyOf(rows.values());
        var checked =
                new RelationGraph(base.basis, result, id -> id.equals(edit.id) ? "edit.row" : "base." + base.path(id));
        return new Plan(result, checked.roles, List.copyOf(cascaded), List.copyOf(review));
    }
}
