package cn.edu.nju.annotation;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.ByteArrayInputStream;
import java.io.IOException;

import static org.assertj.core.api.Assertions.*;

class RuleCatalogTest {
    private final ObjectMapper mapper = new ObjectMapper();

    private RuleCatalog.Definition load(String extra) throws IOException {
        ArrayNode definitions;
        try (var stream = getClass().getResourceAsStream("/rules.json")) {
            definitions = (ArrayNode) mapper.readTree(stream);
        }
        ArrayNode types = (ArrayNode) definitions.get(0).get("types");
        ObjectNode example = mapper.readValue("""
                {"code":"E","name":"举例","description":"举出例证","symbol":"directed",
                 "ordered":true,"min":2,"max":2,"homogeneous":false,"supporting":false,
                 "slots":[{"name":"命题","proposition":true,"individual":null,"relations":[]}]}
                """, ObjectNode.class);
        example.setAll(mapper.readValue(extra, ObjectNode.class));
        types.add(example);
        var input = new ByteArrayInputStream(mapper.writeValueAsBytes(definitions));
        return RuleCatalog.parse(mapper, input).getFirst();
    }

    @Test
    void defaultsToGenericReadingAndPreservesStyles() throws IOException {
        var edge = load("{}").types().getLast();
        assertThat(edge.reading()).isEqualTo("generic");
        assertThat(edge.template()).isNull();
        var group = load("""
                {"symbol":"group","ordered":false,"max":null,
                 "template":"{name}（{args}）","color":"#0a8FC0","dashed":true}
                """).types().getLast();
        assertThat(group.template()).isEqualTo("{name}（{args}）");
        assertThat(group.color()).isEqualTo("#0a8FC0");
        assertThat(group.dashed()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{'symbol':'unknown'}", "{'reading':'unknown'}", "{'max':3}", "{'symbol':'group'}",
            "{'reading':'joint'}", "{'symbol':'identity','ordered':false,'slots':[" +
                    "{'name':'成员','proposition':true,'individual':null,'relations':['S']}]}",
            "{'template':'{0} 举例'}", "{'template':'{0} 举例 {1} {2}'}",
            "{'symbol':'group','ordered':false,'template':'{0}、{1}'}",
            "{'color':'red'}", "{'dashed':'true'}", "{'dash':true}"
    })
    void rejectsIncompatibleDefinitionsBeforeServingThem(String extra) {
        assertThatThrownBy(() -> load(extra.replace('\'', '"')))
                .isInstanceOfAny(IOException.class, IllegalArgumentException.class);
    }
}
