package stirling.software.proprietary.mail;

/** The SMTP server rejected the credentials. */
public class MailAuthenticationException extends MailException {

    public MailAuthenticationException(Throwable cause) {
        super("Authentication failed", cause);
    }
}
