package cn.edu.nju.annotation;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.core.io.ClassPathResource;

class RelationExtensionIT {
    private byte[] extendedRules() throws Exception {
        var mapper = new ObjectMapper();
        try (var input = new ClassPathResource("rules.json").getInputStream()) {
            var rules = mapper.readTree(input);
            var types = (ArrayNode) rules.get(rules.size() - 1).get("types");
            types.add(
                    mapper.readTree(
                            """
                            {
                              "code":"EX", "name":"举例", "description":"以个别判断举例说明一般判断。",
                              "symbol":"directed", "template":"{0} 举例说明 {1}",
                              "ordered":true, "min":2, "max":2, "homogeneous":false, "supporting":false,
                              "slots":[
                                {"name":"实例", "proposition":true, "individual":true, "relations":[]},
                                {"name":"通则", "proposition":true, "individual":false, "relations":[]}
                              ]
                            }
                            """));
            types.add(
                    mapper.readTree(
                            """
                            {
                              "code":"PAR", "name":"并列", "description":"若干命题并列陈述。",
                              "symbol":"group", "ordered":false, "min":2, "max":null,
                              "homogeneous":false, "supporting":false,
                              "slots":[{"name":"成员", "proposition":true, "individual":null, "relations":[]}]
                            }
                            """));
            types.add(
                    mapper.readTree(
                            """
                            {
                              "code":"TRI", "name":"三元", "description":"三个命题共同参与，次序不限。",
                              "symbol":"group", "ordered":false, "min":3, "max":3,
                              "iconSvg":"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#172f44' stroke-width='2'><circle cx='12' cy='12' r='10'/><path d='M6 12H18'/></svg>",
                              "homogeneous":false, "supporting":false,
                              "slots":[{"name":"成员", "proposition":true, "individual":null, "relations":[]}]
                            }
                            """));
            return mapper.writeValueAsBytes(rules);
        }
    }

    @Test
    void acceptsAnAdditionalRelationInTheBrowser() throws Exception {
        var rules = extendedRules();
        var thread = Thread.currentThread();
        var original = thread.getContextClassLoader();
        // 只替换本次启动读取的资源，生产规则与其他测试共用的编译输出保持不变。
        thread.setContextClassLoader(
                new ClassLoader(original) {
                    @Override
                    public InputStream getResourceAsStream(String name) {
                        return name.equals("rules.json")
                                ? new ByteArrayInputStream(rules)
                                : super.getResourceAsStream(name);
                    }
                });
        try (var context =
                new SpringApplicationBuilder(Application.class).run("--server.port=0", "--demo.temporary=true")) {
            var browser =
                    new ProcessBuilder("node", "node_modules/@playwright/test/cli.js", "test", "--grep", "@extension")
                            .directory(Path.of("../frontend").toFile())
                            .redirectErrorStream(true);
            browser.environment()
                    .put("E2E_BACKEND_PORT", context.getEnvironment().getRequiredProperty("local.server.port"));
            browser.environment().put("E2E_EXTENSION", "true");
            var process = browser.start();
            process.getInputStream().transferTo(System.out);
            assertThat(process.waitFor()).isZero();
        } finally {
            thread.setContextClassLoader(original);
        }
    }
}
