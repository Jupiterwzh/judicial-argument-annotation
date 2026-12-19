package cn.edu.nju.annotation;

import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.List;

@RestControllerAdvice
class ApiErrors {
    record Problem(String message, List<?> issues) {}

    @ExceptionHandler(Assignments.Failure.class)
    ResponseEntity<Problem> failure(Assignments.Failure error) {
        return ResponseEntity.status(error.status).body(new Problem(error.getMessage(), error.issues));
    }

    @ExceptionHandler(RelationGraph.Invalid.class)
    ResponseEntity<Problem> invalid(RelationGraph.Invalid error) {
        return ResponseEntity.status(422).body(new Problem(error.getMessage(), error.issues));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<Problem> malformed() {
        return ResponseEntity.badRequest().body(new Problem("请求内容格式错误。", List.of()));
    }
}
