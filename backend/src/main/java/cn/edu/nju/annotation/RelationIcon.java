package cn.edu.nju.annotation;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.core.io.ClassPathResource;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import java.io.IOException;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

final class RelationIcon {
    private static final int MAX_BYTES = 64 * 1024;

    // 仅检查 SVG 文档格式，内容只能由客户端作为图片加载。
    static String resolve(JsonNode inline, JsonNode file) throws IOException {
        if (file != null && inline != null) throw new IllegalArgumentException("iconFile 和 iconSvg 不能同时指定");
        if (file == null && (inline == null || inline.isNull())) return null;
        String svg;
        if (file != null) {
            if (!file.isTextual() || !file.textValue().matches("[\\p{L}\\p{N}_-][\\p{L}\\p{N}_. -]*\\.svg")) {
                throw new IllegalArgumentException("iconFile 须为单个 .svg 文件名");
            }
            try (var input = new ClassPathResource("relation-icons/" + file.textValue()).getInputStream()) {
                var bytes = input.readNBytes(MAX_BYTES + 1);
                checkSize(bytes.length);
                svg = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
            }
        } else {
            if (!inline.isTextual()) throw new IllegalArgumentException("iconSvg 须为字符串");
            svg = inline.textValue();
            checkSize(svg.getBytes(StandardCharsets.UTF_8).length);
        }
        if (svg.startsWith("\uFEFF")) svg = svg.substring(1);
        try {
            var factory = DocumentBuilderFactory.newDefaultNSInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            var parser = factory.newDocumentBuilder();
            parser.setErrorHandler(new DefaultHandler());
            var root = parser.parse(new InputSource(new StringReader(svg))).getDocumentElement();
            if (!"svg".equals(root.getLocalName()) || !"http://www.w3.org/2000/svg".equals(root.getNamespaceURI())) {
                throw new IllegalArgumentException("关系图标须为带 SVG 命名空间的 svg 文档");
            }
        } catch (ParserConfigurationException | SAXException e) {
            throw new IllegalArgumentException("关系图标 SVG 无效", e);
        }
        return svg;
    }

    private static void checkSize(int size) {
        if (size > MAX_BYTES) throw new IllegalArgumentException("关系图标超过 64 KiB");
    }
}
