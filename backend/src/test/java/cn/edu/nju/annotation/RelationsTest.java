package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.EditPlanner.Edit;
import static cn.edu.nju.annotation.EditPlanner.Plan;
import static cn.edu.nju.annotation.RelationGraph.Ref;
import static cn.edu.nju.annotation.RelationGraph.Row;
import static cn.edu.nju.annotation.RelationGraphTest.row;
import static cn.edu.nju.annotation.Relations.Candidates;
import static cn.edu.nju.annotation.Relations.Change;
import static cn.edu.nju.annotation.Relations.Copy;
import static cn.edu.nju.annotation.Relations.Preview;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestClient;

class RelationsTest {
    @TempDir Path directory;
    private static final String CASE = "/relations/relation-01";

    private ConfigurableApplicationContext start() {
        return new SpringApplicationBuilder(Application.class)
                .run("--server.port=0", "--demo.directory=" + directory, "--demo.temporary=false");
    }

    private RestClient client(ConfigurableApplicationContext context) {
        return RestClient.create(
                "http://127.0.0.1:" + context.getEnvironment().getProperty("local.server.port") + "/api");
    }

    private Integer status(RestClient.RequestHeadersSpec<?> request) {
        return request.exchange((req, res) -> res.getStatusCode().value());
    }

    private Copy get(RestClient api) {
        return api.get().uri(CASE).retrieve().body(Copy.class);
    }

    @Test
    void previewsLocalRowsWithoutSavingAndRecoversReceiptsAcrossRestart() throws Exception {
        var joint = row("R1", "J", "P4", "P5");
        var match = row("R2", "M", "R1", "P2");
        var support = row("R3", "S", "R2", "P6");
        Copy saved;
        Change draft;
        try (var context = start()) {
            var api = client(context);
            var original = get(api);
            assertThat(api.get().uri("/relations").retrieve().body(Assignments.Summary[].class))
                    .extracting(Assignments.Summary::id)
                    .containsExactly("relation-01", "relation-02");
            var rental = api.get().uri("/relations/relation-02").retrieve().body(Copy.class);
            var document = api.get().uri("/documents/02").retrieve().body(Documents.Copy.class);
            assertThat(rental).isNotNull();
            assertThat(document).extracting(Documents.Copy::text).isEqualTo(rental.text());
            assertThat(rental.items()).isNotEmpty();
            assertThat(api.get().uri("/documents").retrieve().body(Assignments.Summary[].class)).hasSize(3);
            assertThat(status(api.get().uri("/documents/relation-01"))).isEqualTo(403);
            assertThat(status(api.get().uri("/relations/01"))).isEqualTo(403);
            assertThat(original.items()).hasSize(13);
            assertThat(original.items().getLast().id()).isEqualTo("P13");
            assertThat(original.types()).extracting(RuleCatalog.Type::code).containsExactly("S", "A", "J", "M", "I");
            String binding = original.binding();
            var partial = new Row("R2", "M", Arrays.asList(null, new Ref("P", "P2")));
            var query = new Candidates(0L, binding, List.of(joint), partial, 0);
            assertThat(api.post().uri(CASE + "/candidates").body(query).retrieve().body(Ref[].class))
                    .contains(new Ref("R", "R1"))
                    .doesNotContain(new Ref("P", "P1"));
            var preview = new Preview(0L, binding, List.of(joint, match), new Edit("add", "R3", support));
            var plan = api.post().uri(CASE + "/preview").body(preview).retrieve().body(Plan.class);
            assertThat(plan.rows()).containsExactly(joint, match, support);
            assertThat(plan.roles()).containsEntry("P2", "前提").containsEntry("P6", "结论");
            assertThat(get(api)).isEqualTo(original);
            var invalid = new Change(0L, binding, List.of(joint, row("R2", "M", "R1", "P4")), 3);
            assertThat(status(api.put().uri(CASE + "/draft").body(invalid))).isEqualTo(422);
            assertThat(status(api.post().uri(CASE + "/submit").body(invalid))).isEqualTo(422);
            assertThat(status(api.put().uri(CASE + "/draft").body(new Change(0L, binding, plan.rows(), 3))))
                    .isEqualTo(422);
            assertThat(get(api)).isEqualTo(original);

            draft = new Change(0L, binding, plan.rows(), 6);
            assertThat(status(api.put().uri("/relations/relation-02/draft").body(draft))).isEqualTo(409);
            try (var threads = Executors.newFixedThreadPool(2)) {
                var start = new CountDownLatch(1);
                Callable<Integer> write =
                        () -> {
                            start.await();
                            return status(
                                    api.put()
                                            .uri(CASE + "/draft")
                                            .header("Idempotency-Key", UUID.randomUUID().toString())
                                            .body(draft));
                        };
                var first = threads.submit(write);
                var second = threads.submit(write);
                start.countDown();
                assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder(200, 409);
            }
            saved = get(api);
            assertThat(saved.version()).isOne();
            assertThat(saved.nextNumber()).isEqualTo(6);
            assertThat(saved.rows()).isEqualTo(plan.rows());
            assertThat(api.get().uri("/relations/relation-02").retrieve().body(Copy.class)).isEqualTo(rental);
            assertThat(status(api.post().uri(CASE + "/candidates").body(query))).isEqualTo(409);
            assertThat(status(api.post().uri(CASE + "/preview").body(preview))).isEqualTo(409);
            assertThat(api.get().uri("/documents/01").retrieve().body(Documents.Copy.class).items()).isEmpty();
        }
        try (var context = start()) {
            var api = client(context);
            assertThat(get(api)).isEqualTo(saved);
            var sql = context.getBean(JdbcTemplate.class);
            assertThat(sql.queryForObject("select count(*) from receipt", Integer.class)).isOne();
            sql.update("update relation_basis set version='2'");
            var submit = new Change(1L, saved.binding(), draft.rows(), 6);
            assertThat(status(api.post().uri(CASE + "/submit").body(submit))).isEqualTo(409);
            sql.update("update relation_basis set version='1'");
            var submitted =
                    api.post()
                            .uri(CASE + "/submit")
                            .header("Idempotency-Key", "submit")
                            .body(submit)
                            .retrieve()
                            .body(Copy.class);
            assertThat(submitted.submitted()).isTrue();
            assertThat(submitted.canWithdraw()).isTrue();
            var withdraw = Map.of("version", 2, "binding", saved.binding());
            var restored = api.post().uri(CASE + "/withdraw").body(withdraw).retrieve().body(Copy.class);
            assertThat(restored.rows()).isEqualTo(saved.rows());
            assertThat(restored.submitted()).isFalse();

            var empty = new Change(3L, saved.binding(), List.of(), 6);
            var blank = api.put().uri(CASE + "/draft").body(empty).retrieve().body(Copy.class);
            assertThat(blank.submitted()).isFalse();
            var cleared = new Change(4L, saved.binding(), List.of(), 6);
            var finalCopy = api.post().uri(CASE + "/submit").body(cleared).retrieve().body(Copy.class);
            assertThat(finalCopy.submitted()).isTrue();
            assertThat(finalCopy.notices()).containsExactly("EMPTY_RELATIONS");
            sql.update("update demo_task set stage_open=false where id=?", DemoTask.RELATIONS);
            assertThat(get(api).canWithdraw()).isFalse();
            assertThat(
                            api.post()
                                    .uri(CASE + "/submit")
                                    .header("Idempotency-Key", "submit")
                                    .body(submit)
                                    .retrieve()
                                    .body(Copy.class))
                    .isEqualTo(submitted);
            assertThat(status(api.post().uri(CASE + "/submit").header("Idempotency-Key", "submit").body(cleared)))
                    .isEqualTo(409);
            assertThat(get(api).version()).isEqualTo(5);
            sql.update("update assignment set assigned=false where document_id='relation-01'");
            assertThat(status(api.post().uri(CASE + "/submit").header("Idempotency-Key", "submit").body(submit)))
                    .isEqualTo(403);
        }
    }
}
