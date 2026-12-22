package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Label;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

@Component
final class RuleCatalog {
    record Slot(String name, boolean proposition, Boolean individual, List<String> relations) {
        Slot {
            relations = List.copyOf(relations);
            if (name.isBlank() || (!proposition && relations.isEmpty())) throw new IllegalArgumentException("无效参数位");
        }
    }

    record Type(
            String code,
            String name,
            String description,
            String symbol,
            boolean ordered,
            int min,
            Integer max,
            boolean homogeneous,
            boolean supporting,
            List<Slot> slots,
            String reading,
            String template,
            String iconSvg) {
        Type {
            slots = List.copyOf(slots);
            if (code.isBlank()
                    || name.isBlank()
                    || description.isBlank()
                    || symbol.isBlank()
                    || min < 2
                    || max != null && max < min
                    || slots.isEmpty()
                    || slots.size() > min
                    || !ordered && slots.size() != 1
                    || supporting && (!ordered || !slots.getLast().relations.isEmpty())) {
                throw new IllegalArgumentException("关系定义无效：" + code);
            }
            boolean binary = ordered && Objects.equals(max, 2);
            boolean propositionsOnly = slots.getFirst().relations.isEmpty();
            boolean validSymbol =
                    switch (symbol) {
                        case "directed", "support", "attack", "match" -> binary;
                        case "group", "joint" -> !ordered;
                        case "identity" -> !ordered && propositionsOnly;
                        default -> false;
                    };
            boolean validReading =
                    switch (reading) {
                        case "generic" -> true;
                        case "support", "attack", "match" -> binary;
                        case "joint", "identity" -> !ordered;
                        default -> false;
                    };
            if (!validSymbol
                    || !validReading
                    || template != null && !validTemplate(template, ordered)
                    || iconSvg != null && !Set.of("group", "directed").contains(symbol)) {
                throw new IllegalArgumentException("关系图示或读法无效：" + code);
            }
        }

        private static boolean validTemplate(String template, boolean ordered) {
            String rest = template.replaceAll(ordered ? "\\{(name|args|0|1)}" : "\\{(name|args)}", "");
            return !rest.contains("{")
                    && !rest.contains("}")
                    && (template.contains("{args}") || ordered && template.contains("{0}") && template.contains("{1}"));
        }

        Slot slot(int position) {
            return slots.get(Math.min(position, slots.size() - 1));
        }
    }

    record Definition(String guideVersion, String labelVersion, List<Label> entries, List<Type> types) {
        Definition {
            if (guideVersion.isBlank()
                    || labelVersion.isBlank()
                    || guideVersion.contains("/")
                    || labelVersion.contains("/")) {
                throw new IllegalArgumentException("规范版本号无效");
            }
            entries = List.copyOf(entries);
            validate(entries);
            types = List.copyOf(types);
            var codes = new HashSet<String>();
            for (Type type : types) {
                if (!codes.add(type.code)) throw new IllegalArgumentException("关系代码重复：" + type.code);
            }
            for (Type type : types) {
                for (Slot slot : type.slots) {
                    if (!codes.containsAll(slot.relations)) throw new IllegalArgumentException("引用未知关系：" + type.code);
                }
            }
        }
    }

    private record Version(String guide, String labels) {}

    private final Map<Version, Definition> registry;
    final Definition current;

    @Autowired
    RuleCatalog(ObjectMapper mapper) throws IOException {
        this(load(mapper));
    }

    RuleCatalog(List<Definition> definitions) {
        var byVersion = new HashMap<Version, Definition>();
        for (var definition : definitions) {
            var version = new Version(definition.guideVersion, definition.labelVersion);
            if (byVersion.put(version, definition) != null) throw new IllegalArgumentException("规范版本重复");
        }
        registry = Map.copyOf(byVersion);
        current = definitions.getLast();
    }

    Optional<Definition> find(String guide, String labels) {
        return Optional.ofNullable(registry.get(new Version(guide, labels)));
    }

    private static List<Definition> load(ObjectMapper mapper) throws IOException {
        try (var input = new ClassPathResource("rules.json").getInputStream()) {
            return parse(mapper, input);
        }
    }

    static List<Definition> parse(ObjectMapper mapper, InputStream input) throws IOException {
        JsonNode definitions =
                mapper.reader()
                        .with(
                                DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                                DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                        .readTree(input);
        for (var definition : definitions) {
            for (var node : definition.path("types")) {
                if (!(node instanceof ObjectNode type)) continue;
                if (!type.has("reading")) type.put("reading", "generic");
                if (!type.has("template")) type.putNull("template");
                type.put("iconSvg", RelationIcon.resolve(type.get("iconSvg"), type.remove("iconFile")));
            }
        }
        return mapper.readerForListOf(Definition.class)
                .with(
                        DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES,
                        DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES,
                        DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                .without(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
                .readValue(definitions);
    }

    private static void validate(List<Label> labels) {
        var index = new HashMap<String, Label>();
        var parents = new HashSet<String>();
        for (var label : labels) {
            if (label.code().isBlank()
                    || label.name().isBlank()
                    || label.description().isBlank()
                    || index.put(label.code(), label) != null
                    || label.proposition() != (label.individual() != null)
                    || label.proposition() != (label.normative() != null)) {
                throw new IllegalArgumentException("标签代码重复或属性无效：" + label.code());
            }
            parents.add(label.parent());
        }
        for (var label : labels) {
            if (!label.terminal() && !parents.contains(label.code())) {
                throw new IllegalArgumentException("非终止标签缺少子类型：" + label.code());
            }
            var seen = new HashSet<String>();
            for (var node = label; node.parent() != null; node = index.get(node.parent())) {
                if (!seen.add(node.code()) || !index.containsKey(node.parent())) {
                    throw new IllegalArgumentException("标签层级循环或父级缺失：" + label.code());
                }
            }
        }
        if (labels.stream().noneMatch(label -> label.terminal() && label.proposition())) {
            throw new IllegalArgumentException("规范缺少可提交的命题类型");
        }
    }
}
