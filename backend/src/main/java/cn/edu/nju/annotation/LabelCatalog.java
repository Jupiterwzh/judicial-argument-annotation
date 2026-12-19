package cn.edu.nju.annotation;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.util.*;

import static cn.edu.nju.annotation.Elements.Label;

@Component
final class LabelCatalog {
    record Definition(String guideVersion, String labelVersion, List<Label> entries) {
        Definition {
            if (guideVersion.isBlank() || labelVersion.isBlank()
                    || guideVersion.contains("/") || labelVersion.contains("/")) {
                throw new IllegalArgumentException("规范版本号无效");
            }
            entries = List.copyOf(entries);
            validate(entries);
        }
    }

    final Definition current;

    LabelCatalog(ObjectMapper mapper) throws IOException {
        try (var input = new ClassPathResource("labels.json").getInputStream()) {
            current = mapper.readerFor(Definition.class)
                    .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES,
                            DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES,
                            DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
                    .readValue(input);
        }
    }

    private static void validate(List<Label> labels) {
        var index = new HashMap<String, Label>();
        var parents = new HashSet<String>();
        for (var label : labels) {
            if (label.code().isBlank() || label.name().isBlank() || label.description().isBlank()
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
