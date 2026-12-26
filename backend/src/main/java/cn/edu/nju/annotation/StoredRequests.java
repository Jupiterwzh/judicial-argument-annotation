package cn.edu.nju.annotation;

import static cn.edu.nju.annotation.Assignments.Failure;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.function.Supplier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
class StoredRequests {
    private record Receipt(String digest, String result) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    StoredRequests(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    <T> T execute(String actor, String key, Object request, Class<T> response, Supplier<T> operation) {
        if (key == null) return operation.get();
        String digest = digest(json(request));
        if (key.isBlank() || key.length() > 128 || key.contains("\0")) throw new Failure(400, "请求键无效。");
        var receipts =
                jdbc.query(
                        "select digest, result from receipt where actor = ? and request_key = ?",
                        (rs, i) -> new Receipt(rs.getString(1), rs.getString(2)),
                        actor,
                        key);
        if (!receipts.isEmpty()) {
            var prior = receipts.getFirst();
            if (!prior.digest.equals(digest)) throw reused();
            try {
                return mapper.readValue(prior.result, response);
            } catch (JsonProcessingException e) {
                throw new IllegalStateException(e);
            }
        }

        T result = operation.get();
        if (jdbc.update(
                        """
                        insert into receipt(actor,request_key,digest,result) values (?,?,?,?::jsonb) on conflict do nothing
                        """,
                        actor,
                        key,
                        digest,
                        json(result))
                != 1) throw reused();
        return result;
    }

    private static Failure reused() {
        return new Failure(409, "请求键已用于另一项操作。");
    }

    private static String digest(String value) {
        try {
            return HexFormat.of()
                    .formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    <T> T decode(String value, TypeReference<T> type) {
        try {
            return mapper.readValue(value, type);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
}
