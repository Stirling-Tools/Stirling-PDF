package stirling.software.proprietary.mail;

/** Base of mail sending failures, as Spring's MailException. */
public abstract class MailException extends RuntimeException {

    protected MailException(String msg, Throwable cause) {
        super(msg, cause);
    }
}
