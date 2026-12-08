package stirling.software.proprietary.mail;

import jakarta.mail.internet.MimeMessage;

/** Creates and sends MIME messages over SMTP. */
public interface JavaMailSender {

    MimeMessage createMimeMessage();

    void send(MimeMessage message) throws MailException;
}
