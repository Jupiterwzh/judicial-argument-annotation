package cn.edu.nju.annotation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class RuleCatalogTest {
    private final ObjectMapper mapper = new ObjectMapper();

    private RuleCatalog.Definition load(String extra) throws IOException {
        ArrayNode definitions;
        try (var stream = getClass().getResourceAsStream("/rules.json")) {
            definitions = (ArrayNode) mapper.readTree(stream);
        }
        ArrayNode types = (ArrayNode) definitions.get(0).get("types");
        ObjectNode example =
                mapper.readValue(
                        """
                        {"code":"E","name":"举例","description":"举出例证","symbol":"directed",
                         "ordered":true,"min":2,"max":2,"homogeneous":false,"supporting":false,
                         "slots":[{"name":"命题","proposition":true,"individual":null,"relations":[]}]}
                        """,
                        ObjectNode.class);
        example.setAll(mapper.readValue(extra, ObjectNode.class));
        types.add(example);
        var input = new ByteArrayInputStream(mapper.writeValueAsBytes(definitions));
        return RuleCatalog.parse(mapper, input).getFirst();
    }

    @Test
    void defaultsToGenericReadingAndPreservesTemplates() throws IOException {
        var edge = load("{}").types().getLast();
        assertThat(edge.reading()).isEqualTo("generic");
        assertThat(edge.template()).isNull();
        assertThat(edge.iconSvg()).isNull();
        var group =
                load("""
                {"symbol":"group","ordered":false,"max":null,
                 "template":"{name}（{args}）"}
                """)
                        .types()
                        .getLast();
        assertThat(group.template()).isEqualTo("{name}（{args}）");
    }

    @Test
    void exposesInlineAndPackagedIconsAsSvg() throws IOException {
        var group =
                load("""
                {"symbol":"group","ordered":false,"min":3,"max":3,"iconFile":"minus.svg"}
                """)
                        .types()
                        .getLast();
        assertThat(group.iconSvg()).contains("<circle", "M6 12H18");
        assertThat(mapper.valueToTree(group).has("iconFile")).isFalse();
        var edge = load(mapper.writeValueAsString(Map.of("iconSvg", group.iconSvg()))).types().getLast();
        assertThat(edge.iconSvg()).isEqualTo(group.iconSvg());
    }

    @ParameterizedTest
    @ValueSource(strings = {"<svg/>", "<html/>", "<svg", "<!DOCTYPE svg><svg xmlns='http://www.w3.org/2000/svg'/>"})
    void rejectsInvalidSvg(String svg) {
        assertThatThrownBy(() -> load(mapper.writeValueAsString(Map.of("iconSvg", svg))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void limitsIconSizeInUtf8Bytes() {
        String svg = "<svg xmlns='http://www.w3.org/2000/svg'>" + "图".repeat(22000) + "</svg>";
        assertThatThrownBy(() -> load(mapper.writeValueAsString(Map.of("iconSvg", svg))))
                .hasMessageContaining("64 KiB");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{'symbol':'unknown'}",
                "{'reading':'unknown'}",
                "{'max':3}",
                "{'symbol':'group'}",
                "{'reading':'joint'}",
                "{'symbol':'identity','ordered':false,'slots':["
                        + "{'name':'成员','proposition':true,'individual':null,'relations':['S']}]}",
                "{'template':'{0} 举例'}",
                "{'template':'{0} 举例 {1} {2}'}",
                "{'symbol':'group','ordered':false,'template':'{0}、{1}'}",
                "{'unknown':true}",
                "{'iconFile':'minus.svg','iconSvg':'bad'}",
                "{'iconFile':'../relation-icons/minus.svg'}",
                "{'iconFile':'missing.svg'}",
                "{'symbol':'support','iconFile':'minus.svg'}",
                "{'iconSvg':true}"
            })
    void rejectsIncompatibleDefinitionsBeforeServingThem(String extra) {
        assertThatThrownBy(() -> load(extra.replace('\'', '"')))
                .isInstanceOfAny(IOException.class, IllegalArgumentException.class);
    }
}
