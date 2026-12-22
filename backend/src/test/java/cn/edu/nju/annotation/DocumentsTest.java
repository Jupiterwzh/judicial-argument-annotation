package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Documents.Change;
import static cn.edu.nju.annotation.Documents.Copy;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestClient;

class DocumentsTest {
    @TempDir Path directory;

    private ConfigurableApplicationContext start() {
        return new SpringApplicationBuilder(Application.class)
                .run("--server.port=0", "--demo.directory=" + directory, "--demo.temporary=false");
    }

    private RestClient client(ConfigurableApplicationContext context) {
        return RestClient.create(
                "http://127.0.0.1:" + context.getEnvironment().getProperty("local.server.port") + "/api/documents/01");
    }

    private Copy get(RestClient client) {
        return client.get().retrieve().body(Copy.class);
    }

    private Change edit(Copy copy, String... path) {
        int start = copy.range().start();
        var item = new Item("one", start, start + 2, copy.text().substring(start, start + 2), List.of(path));
        return new Change(copy.version(), copy.binding(), copy.range(), List.of(item));
    }

    private Integer status(RestClient.RequestBodySpec request, Change change) {
        return request.body(change).exchange((req, response) -> response.getStatusCode().value());
    }

    @Test
    void restoresPendingDraftAfterPostgresRestartAndEnforcesSubmissionLifecycle() {
        Copy saved;
        try (var context = start()) {
            var api = client(context);
            var original = get(api);
            var draft = edit(original, "GM");
            var range = new Range(original.range().start(), original.range().end() - 1);
            saved =
                    api.put()
                            .uri("/draft")
                            .body(new Change(0L, draft.binding(), range, draft.items()))
                            .retrieve()
                            .body(Copy.class);
            assertThat(saved.version()).isEqualTo(1);
            assertThat(saved.range()).isEqualTo(range);
            assertThat(saved.items()).isEqualTo(draft.items());
            assertThat(status(api.put().uri("/draft"), edit(original, "SF"))).isEqualTo(409);
            var staleBinding = new Change(saved.version(), "old", saved.range(), saved.items());
            assertThat(status(api.put().uri("/draft"), staleBinding)).isEqualTo(409);
        }
        try (var context = start()) {
            var api = client(context);
            assertThat(get(api)).isEqualTo(saved);
            assertThat(status(api.post().uri("/submit"), edit(saved, "GM"))).isEqualTo(422);
            var submit = edit(saved, "GM", "GM-L");
            var response =
                    api.post()
                            .uri("/submit")
                            .header("Idempotency-Key", "submit")
                            .body(submit)
                            .retrieve()
                            .body(Copy.class);
            assertThat(response.canWithdraw()).isTrue();
            assertThat(response.submitted()).isTrue();
            assertThat(status(api.put().uri("/draft"), edit(response, "SF"))).isEqualTo(409);
            assertThat(status(api.post().uri("/withdraw"), submit)).isEqualTo(409);
            var restored =
                    api.post()
                            .uri("/withdraw")
                            .body(Map.of("binding", response.binding(), "version", response.version()))
                            .retrieve()
                            .body(Copy.class);
            assertThat(restored.submitted()).isFalse();
            assertThat(restored.items()).isEqualTo(submit.items());
            assertThat(
                            api.post()
                                    .uri("/submit")
                                    .header("Idempotency-Key", "submit")
                                    .body(submit)
                                    .retrieve()
                                    .body(Copy.class))
                    .isEqualTo(response);
            assertThat(get(api)).isEqualTo(restored);
            var revised = edit(restored, "SF");
            assertThat(status(api.post().uri("/submit").header("Idempotency-Key", "submit"), revised)).isEqualTo(409);
            assertThat(status(api.post().uri("/submit"), revised)).isEqualTo(200);
            var sql = context.getBean(JdbcTemplate.class);
            sql.update("update demo_task set label_version=label_version || '-unknown'");
            assertThat(api.get().exchange((req, res) -> res.getStatusCode().value()).intValue()).isEqualTo(409);
            sql.update(
                    "update demo_task set label_version=?", context.getBean(RuleCatalog.class).current.labelVersion());
            sql.update("update demo_task set stage_open=false");
            var closed = get(api);
            assertThat(closed.canWithdraw()).isFalse();
            assertThat(status(api.post().uri("/withdraw"), edit(closed))).isEqualTo(409);
            sql.update("update assignment set assigned=false where actor='demo'");
            assertThat(status(api.post().uri("/submit").header("Idempotency-Key", "submit"), submit)).isEqualTo(403);
        }
    }
}
