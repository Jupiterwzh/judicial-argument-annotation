package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Elements.Item;
import static cn.edu.nju.annotation.Elements.Range;
import static cn.edu.nju.annotation.PropositionComparison.Submission;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class DemoTask implements ApplicationRunner {
    static final String ACTOR = "demo";
    static final String TASK = "civil";
    static final String RELATIONS = "civil-relations";
    static final String ADJUDICATION = "civil-adjudication";

    private final JdbcTemplate jdbc;
    private final RuleCatalog.Definition rules;
    private final ObjectMapper mapper;
    private final AdjudicationService adjudication;

    DemoTask(JdbcTemplate jdbc, RuleCatalog catalog, ObjectMapper mapper, AdjudicationService adjudication) {
        this.jdbc = jdbc;
        this.rules = catalog.current;
        this.mapper = mapper;
        this.adjudication = adjudication;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) throws Exception {
        for (var task : List.of(TASK, RELATIONS, ADJUDICATION)) {
            jdbc.update(
                    "insert into demo_task(id, guide_version, label_version) values (?, ?, ?) on conflict do nothing",
                    task,
                    rules.guideVersion(),
                    rules.labelVersion());
        }
        laborCase();
        rentalCase();
        add(
                TASK,
                "03",
                "青禾公司与云川公司买卖合同纠纷案（模拟长文）",
                "民事判决书（教学模拟）\n\n青禾公司请求云川公司支付分批交付的货款。云川公司认为部分货物短缺、受损，并提出抵扣请求。\n\n本院认为，",
                deliveries(),
                "综上，判决如下：\n云川公司支付剩余货款，驳回青禾公司的其他诉讼请求。");
    }

    private record Fragment(String text, String label) {}

    private void rentalCase() throws com.fasterxml.jackson.core.JsonProcessingException {
        addCase(
                "02",
                "陈某与林某房屋租赁合同纠纷案（模拟）",
                "民事判决书（教学模拟）\n\n原告陈某诉请返还租赁押金。被告林某辩称需从押金中扣除维修费。\n\n本院认为，",
                "综上，判决如下：\n林某返还陈某押金 3000 元。",
                List.of(
                        new Fragment("本案争议焦点是林某是否有权扣除维修费。\n", "IS"),
                        new Fragment("双方在租赁合同中约定，承租人交还房屋后，出租人应在七日内退还押金。", "SM-C"),
                        new Fragment("陈某于四月二日交付钥匙，林某当日签收。", "SF"),
                        new Fragment("双方在交接单上注明房屋设施完好。\n", "SF"),
                        new Fragment("林某提交的照片拍摄于交接后一个月，", "SF"),
                        new Fragment("无法据此认定陈某曾损坏房屋设施。", "SF"),
                        new Fragment("因此，对林某要求扣除维修费的抗辩，本院不予采纳。", "SM"),
                        new Fragment("林某应当全额返还押金。", "SM")));
    }

    private void laborCase() throws com.fasterxml.jackson.core.JsonProcessingException {
        String title = "余某与徐某劳务合同纠纷案";
        String before =
                "江苏省南京市鼓楼区人民法院\n（2023）苏 0106 民初 18909 号\n（标注规范示例，裁判理由以外的段落为模拟内容）\n\n"
                        + "原告余某请求被告徐某支付劳务报酬。双方对尚欠数额存在争议。\n\n本院认为，";
        String after = "综上所述，依照有关规定，判决如下：\n被告向原告支付劳务报酬 11000 元，驳回原告的其他诉讼请求。";
        addCase(
                "01",
                title,
                before,
                after,
                List.of(
                        new Fragment("依法成立的合同，自成立时生效。", "GM-L"),
                        new Fragment("当事人应当按照约定全面履行自己的义务。", "GM-L"),
                        new Fragment("当事人一方未支付价款、报酬、租金、利息，或者不履行其他金钱债务的，对方可以请求其支付。", "GM-L"),
                        new Fragment("本案中，原、被告之间系劳务合同关系，", "SM"),
                        new Fragment("原告已依约提供劳务，", "SF"),
                        new Fragment("被告应按照原、被告之间的约定给付劳务报酬。", "SM"),
                        new Fragment("根据原告提交的欠条、微信转账记录可以认定，", "SF"),
                        new Fragment("被告尚欠原告劳务报酬 11000 元，", "SF"),
                        new Fragment("被告应向原告支付该 11000 元。", "SM"),
                        new Fragment("原告主张另有劳务报酬 600 元，", "SF"),
                        new Fragment("但其提供的证据不足以证明其主张，", "SF"),
                        new Fragment("对其主张被告支付该 600 元劳务报酬的请求，", "SM"),
                        new Fragment("本院不予支持。", "SM")));
    }

    private void addCase(String id, String title, String before, String after, List<Fragment> fragments)
            throws com.fasterxml.jackson.core.JsonProcessingException {
        int start = before.codePointCount(0, before.length());
        var items = new ArrayList<Elements.Item>();
        var reasons = new StringBuilder();
        for (var fragment : fragments) {
            int offset = start + reasons.codePointCount(0, reasons.length());
            reasons.append(fragment.text);
            var labels =
                    switch (fragment.label) {
                        case "GM-L" -> List.of("GM", "GM-L");
                        case "SM-C" -> List.of("SM", "SM-C");
                        default -> List.of(fragment.label);
                    };
            items.add(
                    new Elements.Item(
                            "P" + (items.size() + 1),
                            offset,
                            start + reasons.codePointCount(0, reasons.length()),
                            fragment.text,
                            labels));
        }
        String relationId = "relation-" + id;
        add(TASK, id, title, before, reasons.toString(), after);
        add(RELATIONS, relationId, title, before, reasons.toString(), after);
        jdbc.update(
                """
                insert into relation_basis(document_id, version, range_start, range_end, items)
                values (?,'1',?,?,?::jsonb) on conflict do nothing
                """,
                relationId,
                start,
                items.getLast().end(),
                mapper.writeValueAsString(items));
        String reviewId = "review-" + id;
        int inserted =
                jdbc.update(
                        """
                        insert into document(id,task_id,title,body,body_version) values (?,?,?,?,'1')
                        on conflict do nothing
                        """,
                        reviewId,
                        ADJUDICATION,
                        title,
                        before + reasons + after);
        if (inserted == 1)
            adjudication.open(reviewId, id.equals("01") ? laborSubmissions(items) : rentalSubmissions(items), ACTOR);
    }

    private List<Submission> laborSubmissions(List<Item> items) {
        var first = new ArrayList<>(items);
        first.remove(6);
        var second = new ArrayList<>(first);
        var left = items.get(3);
        var right = items.get(4);
        var debt = items.get(7);
        second.set(second.indexOf(debt), new Item(debt.id(), debt.start(), debt.end(), debt.text(), List.of("SM")));
        second.set(3, new Item(left.id(), left.start(), right.end(), left.text() + right.text(), List.of("SM")));
        second.remove(right);
        second.remove(items.get(9));
        var third = new ArrayList<>(first);
        third.set(3, new Item(left.id(), left.start(), left.end(), left.text(), List.of("SF")));
        int start = items.getFirst().start();
        int end = items.getLast().end();
        return List.of(
                new Submission("标注者甲", new Range(start, end), first),
                new Submission("标注者乙", new Range(start - "本院认为，".length(), end), second),
                new Submission("标注者丙", new Range(start, end), third));
    }

    private List<Submission> rentalSubmissions(List<Item> items) {
        return List.of(
                new Submission("标注者甲", new Range(items.getFirst().start(), items.get(2).end()), items.subList(0, 3)),
                new Submission(
                        "标注者乙", new Range(items.get(4).start(), items.getLast().end()), items.subList(4, items.size())),
                new Submission("标注者丙", new Range(items.get(1).start(), items.get(2).end()), items.subList(1, 3)));
    }

    private void add(String task, String id, String title, String before, String reasons, String after) {
        jdbc.update(
                """
                insert into document(id, task_id, title, body, body_version) values (?,?,?,?,'1')
                on conflict do nothing
                """,
                id,
                task,
                title,
                before + reasons + after);
        int start = before.codePointCount(0, before.length());
        for (String actor : new String[] {ACTOR, "peer"}) {
            jdbc.update(
                    """
                    insert into assignment(document_id, actor, range_start, range_end)
                    values (?,?,?,?) on conflict do nothing
                    """,
                    id,
                    actor,
                    start,
                    start + reasons.codePointCount(0, reasons.length()));
        }
    }

    private String deliveries() {
        var reasoning =
                new StringBuilder("本案的争议焦点是各批次的实际交付数量、货物质量及相应价款。双方按月对账，约定以收货仓库复核的件数为结算依据。青禾公司与云川公司对框架协议的真实性均无异议。\n");
        String[] findings = {
            "云川公司主张部分箱体外包装破损。到货照片可以看到包装一角存在压痕，但不能据此认定箱内货品已经损坏。云川公司亦未能提供拆箱记录，故本批不予扣减。",
            "双方在收货单旁共同注明短少两箱。青禾公司称已于次日补送，但其提交的运输凭证缺少签收记录。故应在出库数量中扣除两箱。",
            "云川公司称另有退货。物流记录显示逆向运单已经取消，仓库亦未办理退货入库。现有证据无法证明货物已实际退回，该项抗辩不能成立。",
            "收货人虽未在纸质单据上签名，但其通过双方指定的业务邮箱确认了全部数量，邮件附件中的条码清单亦与本批货物逐一对应，足以认定交付完成。",
            "质检员在验收当日发现一箱货物受潮。青禾公司回函同意将该箱从结算数量中扣除。双方已就瑕疵处理达成一致，本院据此确认应付货款范围。"
        };
        for (int batch = 1; batch <= 50; batch++) {
            reasoning
                    .append('\n')
                    .append("关于第%d批货物的交付。".formatted(batch))
                    .append('\n')
                    .append("青禾公司提交了编号为 QH-%03d 的出库单，载明发出货物 %d 箱。".formatted(batch, 100 + batch))
                    .append("本院将该单据与承运人的运单及云川公司仓库的入库台账进行核对，三者所载订单编号和收货地址一致。")
                    .append(findings[(batch - 1) % findings.length])
                    .append("\n");
        }
        return reasoning.append("\n综上，各批次应按前述认定的数量及双方确认的统一单价结算。云川公司已付部分应当抵扣，剩余货款应支付给青禾公司。").toString();
    }
}
