package com.example.orders.orders;

import java.util.Locale;
import org.springframework.context.MessageSource;
import org.springframework.stereotype.Component;

/** Wording from the common module's messages.properties, so Spring Boot auto-configures a MessageSource from a bundle on the classpath. */
@Component
public class OrderMessages {
    private final MessageSource messages;

    public OrderMessages(MessageSource messages) {
        this.messages = messages;
    }

    public String confirmation(String order) {
        return messages.getMessage("orders.confirmed", new Object[] {order}, Locale.ENGLISH);
    }
}
