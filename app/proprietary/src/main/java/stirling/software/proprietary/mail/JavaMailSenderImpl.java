package stirling.software.proprietary.mail;

import java.util.Date;
import java.util.Properties;

import jakarta.mail.AuthenticationFailedException;
import jakarta.mail.MessagingException;
import jakarta.mail.Session;
import jakarta.mail.Transport;
import jakarta.mail.internet.MimeMessage;

/** SMTP sender on Jakarta Mail with Spring's JavaMailSenderImpl behaviour. */
public class JavaMailSenderImpl implements JavaMailSender {

    private final Properties javaMailProperties = new Properties();
    private String host;
    private int port = -1;
    private String username;
    private String password;
    private String defaultEncoding;
    private volatile Session session;

    public Properties getJavaMailProperties() {
        return javaMailProperties;
    }

    public void setHost(String host) {
        this.host = host;
    }

    public void setPort(int port) {
        this.port = port;
    }

    public void setUsername(String username) {
        this.username = username;
    }

    public void setPassword(String password) {
        this.password = password;
    }

    public void setDefaultEncoding(String defaultEncoding) {
        this.defaultEncoding = defaultEncoding;
    }

    public String getDefaultEncoding() {
        return defaultEncoding;
    }

    Session getSession() {
        Session s = session;
        if (s == null) {
            s = Session.getInstance(javaMailProperties);
            session = s;
        }
        return s;
    }

    @Override
    public MimeMessage createMimeMessage() {
        return new EncodingMimeMessage(getSession(), defaultEncoding);
    }

    @Override
    public void send(MimeMessage message) {
        Transport transport;
        try {
            transport = getSession().getTransport("smtp");
            transport.connect(host, port, emptyToNull(username), emptyToNull(password));
        } catch (AuthenticationFailedException e) {
            throw new MailAuthenticationException(e);
        } catch (MessagingException e) {
            throw new MailSendException("Mail server connection failed", e);
        }
        try {
            if (message.getSentDate() == null) {
                message.setSentDate(new Date());
            }
            String messageId = message.getMessageID();
            message.saveChanges();
            if (messageId != null) {
                message.setHeader("Message-ID", messageId);
            }
            transport.sendMessage(message, message.getAllRecipients());
        } catch (MessagingException e) {
            throw new MailSendException("Failed messages: " + e, e);
        } finally {
            try {
                transport.close();
            } catch (MessagingException ignored) {
                // closing a failed transport is best effort
            }
        }
    }

    private static String emptyToNull(String s) {
        return s == null || s.isEmpty() ? null : s;
    }

    /** Carries the sender's default encoding to {@link MimeMessageHelper}. */
    static final class EncodingMimeMessage extends MimeMessage {
        final String defaultEncoding;

        EncodingMimeMessage(Session session, String defaultEncoding) {
            super(session);
            this.defaultEncoding = defaultEncoding;
        }
    }
}
