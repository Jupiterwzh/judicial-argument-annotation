package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Adjudications.Change;
import static cn.edu.nju.annotation.Adjudications.Copy;
import static cn.edu.nju.annotation.Adjudications.EditingBase;
import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;
import static cn.edu.nju.annotation.PropositionComparison.Candidate;
import static cn.edu.nju.annotation.PropositionComparison.Group;
import static cn.edu.nju.annotation.PropositionComparison.Submission;
import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.web.client.RestClient;

class AdjudicationsTest {
    private static final String FIRST = "/adjudications/review-01";
    private static final String SECOND = "/adjudications/review-02";
    @TempDir Path directory;

    private ConfigurableApplicationContext start() {
        return new SpringApplicationBuilder(Application.class).run("--server.port=0", "--demo.directory=" + directory);
    }

    private RestClient client(ConfigurableApplicationContext context) {
        return RestClient.create(
                "http://127.0.0.1:" + context.getEnvironment().getProperty("local.server.port") + "/api");
    }

    private Integer status(RestClient.RequestHeadersSpec<?> request) {
        return request.exchange((req, res) -> res.getStatusCode().value());
    }

    private Copy get(RestClient api, String path) {
        return api.get().uri(path).retrieve().body(Copy.class);
    }

    private Change decided(Copy copy, List<Item> items) {
        return new Change(
                copy.version(), copy.binding(), copy.range(), items, copy.groups().stream().map(Group::id).toList());
    }

    private List<Item> proposal(Group group, String source) {
        return group.candidates().stream()
                .filter(candidate -> candidate.sources().contains(source))
                .map(Candidate::item)
                .toList();
    }

    private void checkProposals(Copy copy) {
        assertThat(copy.submissions()).extracting(Submission::source).containsExactly("标注者甲", "标注者乙", "标注者丙");
        assertThat(copy.groups()).extracting(g -> g.candidates().size()).containsExactly(4, 2, 1);
        var split = copy.groups().getFirst();
        var first = proposal(split, "标注者甲");
        var second = proposal(split, "标注者乙");
        var third = proposal(split, "标注者丙");
        assertThat(first).extracting(Item::labels).containsExactly(List.of("SM"), List.of("SF"));
        assertThat(second).extracting(Item::text).containsExactly(first.getFirst().text() + first.getLast().text());
        assertThat(third).extracting(Item::labels).containsExactly(List.of("SF"), List.of("SF"));
        assertThat(third.getLast()).isEqualTo(first.getLast());
        assertThat(copy.groups().get(1).candidates())
                .extracting(Candidate::sources)
                .containsExactly(List.of("标注者甲", "标注者丙"), List.of("标注者乙"));
        assertThat(copy.groups().getLast().candidates().getFirst().sources()).containsExactly("标注者甲", "标注者丙");
    }

    @Test
    void recoversDraftAndRecomparesImmutableOriginalsBeforeSealing() {
        Copy initial;
        Copy saved;
        try (var context = start()) {
            var api = client(context);
            assertThat(api.get().uri("/adjudications").retrieve().body(Assignments.Summary[].class))
                    .extracting(Assignments.Summary::id)
                    .containsExactly("review-01", "review-02");
            assertThat(status(api.get().uri("/adjudications/01"))).isEqualTo(403);
            assertThat(status(api.get().uri("/documents/review-01"))).isEqualTo(403);
            var response = api.get().uri(FIRST).retrieve().body(JsonNode.class);
            assertThat(response.path("editingBase").isNull()).isTrue();
            initial = get(api, FIRST);
            checkProposals(initial);
            assertThat(initial.items()).isNotEmpty();
            var candidate = initial.groups().getFirst().candidates().getFirst().item();
            var revised = new Item(candidate.id(), candidate.start(), candidate.end(), candidate.text(), List.of());
            var pending = decided(initial, List.of(revised));
            var premature = new Change(0L, initial.binding(), initial.range(), pending.items(), List.of("G1", "G3"));
            assertThat(status(api.put().uri(FIRST + "/draft").body(premature))).isEqualTo(422);
            var overlapping =
                    new Change(
                            0L,
                            initial.binding(),
                            initial.range(),
                            initial.groups().getFirst().candidates().stream().map(Candidate::item).toList(),
                            List.of());
            assertThat(status(api.put().uri(FIRST + "/draft").body(overlapping))).isEqualTo(422);
            assertThat(get(api, FIRST)).isEqualTo(initial);
            assertThat(status(api.post().uri(FIRST + "/finalize").body(pending))).isEqualTo(422);
            var edits = new EditingBase(pending.range(), pending.items(), pending.confirmed());
            var reopen =
                    new Change(0L, initial.binding(), initial.range(), pending.items(), List.of("G1", "G3"), edits);
            saved = api.put().uri(FIRST + "/draft").body(reopen).retrieve().body(Copy.class);
            assertThat(saved.items()).containsExactly(revised);
            assertThat(saved.confirmed()).containsExactly("G1", "G3");
            assertThat(saved.editingBase()).isEqualTo(edits);
            assertThat(saved.submissions()).isEqualTo(initial.submissions());
            assertThat(status(api.put().uri(FIRST + "/draft").body(pending))).isEqualTo(409);
        }
        try (var context = start()) {
            var api = client(context);
            assertThat(get(api, FIRST)).isEqualTo(saved);
            assertThat(status(api.post().uri(FIRST + "/finalize").body(decided(saved, saved.items())))).isEqualTo(422);
            var reset =
                    api.post()
                            .uri(FIRST + "/reset")
                            .body(Map.of("version", saved.version(), "binding", saved.binding()))
                            .retrieve()
                            .body(Copy.class);
            assertThat(reset).usingRecursiveComparison().ignoringFields("version").isEqualTo(initial);
            var missing =
                    new Change(reset.version(), reset.binding(), reset.range(), reset.items(), List.of("G1", "G2"));
            assertThat(status(api.post().uri(FIRST + "/finalize").body(missing))).isEqualTo(422);
            var invalid =
                    new Change(
                            reset.version(), reset.binding(), reset.range(), reset.items(), List.of("G1", "G2", "G2"));
            assertThat(status(api.post().uri(FIRST + "/finalize").body(invalid))).isEqualTo(422);
            assertThat(status(api.post().uri(FIRST + "/finalize").body(decided(reset, List.of())))).isEqualTo(422);
            assertThat(get(api, FIRST)).isEqualTo(reset);
            var selected = new ArrayList<>(reset.items());
            var third = proposal(reset.groups().getFirst(), "标注者丙");
            selected.addAll(third);
            var finish = decided(reset, selected);
            var sealed =
                    api.post()
                            .uri(FIRST + "/finalize")
                            .header("Idempotency-Key", "seal")
                            .body(finish)
                            .retrieve()
                            .body(Copy.class);
            assertThat(sealed.submitted()).isTrue();
            assertThat(sealed.items()).containsExactlyInAnyOrderElementsOf(selected);
            assertThat(sealed.submissions()).isEqualTo(initial.submissions());
            assertThat(
                            api.post()
                                    .uri(FIRST + "/finalize")
                                    .header("Idempotency-Key", "seal")
                                    .body(finish)
                                    .retrieve()
                                    .body(Copy.class))
                    .isEqualTo(sealed);
            var overwrite = decided(sealed, List.of());
            assertThat(status(api.post().uri(FIRST + "/reset").body(overwrite))).isEqualTo(409);
            assertThat(status(api.put().uri(FIRST + "/draft").body(overwrite))).isEqualTo(409);
            assertThat(get(api, FIRST)).isEqualTo(sealed);
            var jdbc = context.getBean(JdbcTemplate.class);
            assertThat(
                            jdbc.queryForObject(
                                    """
                                    select a.finalized_by from proposition_adjudication a join relation_basis b using(document_id)
                                    where document_id='review-01' and a.finalized_at is not null and a.work->'items'=b.items
                                    and a.work->'range'=jsonb_build_object('start',b.range_start,'end',b.range_end)
                                    """,
                                    String.class))
                    .isEqualTo(DemoTask.ACTOR);
            jdbc.update("update proposition_adjudication set actor='other' where document_id='review-01'");
            assertThat(status(api.post().uri(FIRST + "/finalize").header("Idempotency-Key", "seal").body(finish)))
                    .isEqualTo(403);
        }
    }

    @Test
    void allowsItemsBetweenSubmissionsAndRejectsOutOfBoundsConcurrentOrReassignedWrites() throws Exception {
        try (var context = start()) {
            var api = client(context);
            var initial = get(api, SECOND);
            assertThat(initial.submissions()).hasSize(3);
            var left = initial.submissions().getFirst().range();
            var right = initial.submissions().get(1).range();
            assertThat(initial.range()).isEqualTo(new Range(left.start(), right.end()));
            assertThat(initial.legacyCoverage()).isFalse();
            int start = left.end();
            int end = right.start();
            var crossing = new Item("cross", start, end, initial.text().substring(start, end), List.of("SF"));
            var confirmed = initial.groups().stream().map(Group::id).toList();
            var change =
                    new Change(initial.version(), initial.binding(), initial.range(), List.of(crossing), confirmed);
            assertThat(status(api.put().uri(SECOND + "/draft").body(Map.of("ranges", List.of(left, right)))))
                    .isEqualTo(400);
            try (var threads = Executors.newFixedThreadPool(2)) {
                var gate = new CountDownLatch(1);
                Callable<Integer> save =
                        () -> {
                            gate.await();
                            return status(api.put().uri(SECOND + "/draft").body(change));
                        };
                var first = threads.submit(save);
                var second = threads.submit(save);
                gate.countDown();
                assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder(200, 409);
            }
            var draft = get(api, SECOND);
            assertThat(draft.items()).containsExactly(crossing);
            var outside = new Change(draft.version(), draft.binding(), left, draft.items(), confirmed);
            assertThat(status(api.put().uri(SECOND + "/draft").body(outside))).isEqualTo(422);
            assertThat(status(api.post().uri(SECOND + "/finalize").body(outside))).isEqualTo(422);
            assertThat(get(api, SECOND)).isEqualTo(draft);
            var jdbc = context.getBean(JdbcTemplate.class);
            jdbc.update("update proposition_adjudication set generation=generation+1 where document_id='review-02'");
            assertThat(status(api.post().uri(SECOND + "/finalize").body(decided(draft, draft.items())))).isEqualTo(409);
            var current = get(api, SECOND);
            var corrected =
                    new Change(current.version(), current.binding(), initial.range(), current.items(), confirmed);
            var sealed = api.post().uri(SECOND + "/finalize").body(corrected).retrieve().body(Copy.class);
            assertThat(sealed.range()).isEqualTo(initial.range());
            assertThat(sealed.items()).containsExactly(crossing);
            jdbc.update("update document set excluded=true where id='review-02'");
            assertThat(status(api.get().uri(SECOND))).isEqualTo(403);
        }
    }

    @Test
    void reportsAllAffectedItemsAndRejectsWholeInvalidProposalsWithoutSaving() {
        try (var context = start()) {
            var api = client(context);
            var initial = get(api, SECOND);
            var proposal = initial.submissions().getFirst().items();
            var selected =
                    Map.of(
                            "version",
                            initial.version(),
                            "binding",
                            initial.binding(),
                            "range",
                            initial.range(),
                            "rangeConfirmed",
                            false,
                            "items",
                            proposal,
                            "confirmed",
                            List.of());
            assertThat(status(api.put().uri(SECOND + "/draft").body(selected))).isEqualTo(200);
            var saved = get(api, SECOND);
            var shortened = new Range(initial.range().start(), proposal.getFirst().end() - 1);
            var outside = new Change(saved.version(), saved.binding(), shortened, proposal, List.of());
            record Rejection(String message, List<Elements.Issue> issues) {}
            var problem =
                    api.put()
                            .uri(SECOND + "/draft")
                            .body(outside)
                            .exchange((request, response) -> {
                                assertThat(response.getStatusCode().value()).isEqualTo(422);
                                return response.bodyTo(Rejection.class);
                            });
            assertThat(Objects.requireNonNull(problem).issues())
                    .extracting(Elements.Issue::itemId)
                    .containsExactlyElementsOf(proposal.stream().map(Item::id).toList());
            assertThat(get(api, SECOND)).isEqualTo(saved);
            var partial = new Change(saved.version(), saved.binding(), shortened, List.of(), List.of());
            assertThat(status(api.put().uri(SECOND + "/draft").body(partial))).isEqualTo(200);
            var narrowed = get(api, SECOND);
            assertThat(narrowed.range()).isEqualTo(shortened);
            assertThat(narrowed.groups()).isEqualTo(initial.groups());
            var retry = new Change(narrowed.version(), narrowed.binding(), shortened, proposal, List.of());
            assertThat(status(api.put().uri(SECOND + "/draft").body(retry))).isEqualTo(422);
            assertThat(get(api, SECOND)).isEqualTo(narrowed);
        }
    }

    @Test
    void migratesPreviousCoverageOnceAndPreservesLockedItemsAndBasis() {
        Copy single;
        Copy draft;
        try (var context = start()) {
            var api = client(context);
            var first = get(api, FIRST);
            single = api.put().uri(FIRST + "/draft").body(decided(first, first.items())).retrieve().body(Copy.class);
            var second = get(api, SECOND);
            var change = decided(second, second.submissions().getFirst().items());
            assertThat(status(api.put().uri(SECOND + "/draft").body(change))).isEqualTo(200);
            draft = get(api, SECOND);
            var jdbc = context.getBean(JdbcTemplate.class);
            jdbc.update(
                    """
                    update proposition_adjudication set work=(work-'range')||jsonb_build_object('rangeConfirmed',true,'ranges',
                        case when document_id='review-01' then jsonb_build_array(work->'range')
                        else jsonb_build_array(submissions->0->'range',submissions->1->'range') end)
                    """);
            jdbc.update(
                    """
                    insert into document(id,task_id,title,body,body_version)
                    select 'legacy',task_id,title,body,body_version from document where id='review-02'
                    """);
            jdbc.update(
                    """
                    insert into document(id,task_id,title,body,body_version)
                    select 'outside',task_id,title,body,body_version from document where id='review-02'
                    """);
            jdbc.update(
                    """
                    insert into proposition_adjudication(document_id,submissions,actor,version,work)
                    select 'outside',submissions,actor,version,(work-'ranges')||jsonb_build_object('range',submissions->1->'range')
                    from proposition_adjudication where document_id='review-02'
                    """);
            jdbc.update(
                    """
                    insert into proposition_adjudication(document_id,submissions,actor,version,work,finalized_at,finalized_by)
                    select 'legacy',submissions,actor,version,work,now(),actor
                    from proposition_adjudication where document_id='review-02'
                    """);
            jdbc.execute("alter table relation_basis add column ranges jsonb");
            jdbc.update(
                    """
                    insert into relation_basis(document_id,version,range_start,range_end,items,ranges)
                    select document_id,version,?,?,work->'items',work->'ranges'
                    from proposition_adjudication where document_id='legacy'
                    """,
                    draft.range().start(),
                    draft.range().end());
            jdbc.update(
                    """
                    insert into receipt(actor,request_key,digest,result)
                    select actor,'prior-key','prior-digest',work from proposition_adjudication where document_id='review-02'
                    """);
        }
        try (var context = start()) {
            var api = client(context);
            var jdbc = context.getBean(JdbcTemplate.class);
            new ResourceDatabasePopulator(new ClassPathResource("schema.sql"))
                    .execute(context.getBean(DataSource.class));
            assertThat(get(api, FIRST)).isEqualTo(single);
            var repaired = get(api, "/adjudications/outside");
            assertThat(repaired.legacyCoverage()).isTrue();
            assertThat(repaired.items()).isEqualTo(draft.items());
            assertThat(repaired.confirmed()).isEqualTo(draft.confirmed());
            assertThat(repaired.range()).isEqualTo(new Range(draft.items().getFirst().start(), draft.range().end()));
            assertThat(repaired.version()).isEqualTo(draft.version() + 1);
            assertThat(status(api.put().uri("/adjudications/outside/draft").body(decided(repaired, repaired.items()))))
                    .isEqualTo(200);
            assertThat(get(api, "/adjudications/outside").legacyCoverage()).isFalse();
            assertThat(
                            jdbc.queryForObject(
                                    """
                                    select count(*) from proposition_adjudication
                                    where document_id='outside' and legacy_work->'range'=submissions->1->'range'
                                    """,
                                    Integer.class))
                    .isOne();
            var converted = get(api, SECOND);
            assertThat(converted.range()).isEqualTo(draft.range());
            assertThat(converted.version()).isEqualTo(draft.version() + 1);
            assertThat(converted.legacyCoverage()).isTrue();
            assertThat(converted.confirmed()).isEqualTo(draft.confirmed());
            assertThat(converted.items()).isEqualTo(draft.items());
            assertThat(
                            status(
                                    api.put()
                                            .uri(SECOND + "/draft")
                                            .header("Idempotency-Key", "prior-key")
                                            .body(decided(converted, converted.items()))))
                    .isEqualTo(409);
            var restored =
                    api.put()
                            .uri(SECOND + "/draft")
                            .body(decided(converted, converted.items()))
                            .retrieve()
                            .body(Copy.class);
            assertThat(restored.legacyCoverage()).isFalse();
            var sealed = get(api, "/adjudications/legacy");
            assertThat(sealed.submitted()).isTrue();
            assertThat(sealed.legacyCoverage()).isTrue();
            assertThat(sealed.version()).isEqualTo(draft.version());
            assertThat(sealed.range()).isEqualTo(draft.range());
            assertThat(sealed.items()).isEqualTo(draft.items());
            assertThat(status(api.post().uri("/adjudications/legacy/reset").body(decided(sealed, sealed.items()))))
                    .isEqualTo(409);
            assertThat(
                            jdbc.queryForObject(
                                    """
                                    select count(*) from proposition_adjudication a join relation_basis b using(document_id)
                                    where document_id='legacy' and a.legacy_work->'ranges'=b.ranges and a.legacy_work->'items'=b.items
                                        and a.work->'range'=jsonb_build_object('start',b.range_start,'end',b.range_end)
                                    """,
                                    Integer.class))
                    .isOne();
        }
    }

    @Test
    void sealsExactSubmissionsAutomaticallyWithoutAssigningAReviewer() {
        try (var context = start()) {
            var jdbc = context.getBean(JdbcTemplate.class);
            jdbc.update(
                    "insert into demo_task(id,guide_version,label_version) select 'auto',guide_version,label_version from demo_task where id=?",
                    DemoTask.ADJUDICATION);
            jdbc.update(
                    "insert into document(id,task_id,title,body,body_version) values ('exact','auto','一致','原文','1')");
            var range = new Range(0, 2);
            var first = new Submission("A", range, List.of(new Item("1", 0, 2, "原文", List.of("SF"))));
            var second = new Submission("B", range, List.of(new Item("2", 0, 2, "原文", List.of("SF"))));
            var third = new Submission("C", range, List.of(new Item("3", 0, 2, "原文", List.of("SF"))));
            var service = context.getBean(AdjudicationService.class);
            service.open("exact", List.of(first, second, third), DemoTask.ACTOR);
            assertThat(service.list("auto", DemoTask.ACTOR)).isEmpty();
            assertThat(
                            jdbc.queryForObject(
                                    """
                                    select count(*) from proposition_adjudication join relation_basis using(document_id)
                                    where document_id='exact' and finalized_at is not null and finalized_by is null
                                        and actor is null and jsonb_array_length(submissions)=3 and jsonb_array_length(items)=1
                                    """,
                                    Integer.class))
                    .isOne();
            assertThat(jdbc.queryForObject("select stage_open from demo_task where id='auto'", Boolean.class))
                    .isFalse();
        }
    }
}
