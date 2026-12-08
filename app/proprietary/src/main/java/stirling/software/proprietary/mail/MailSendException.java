package stirling.software.proprietary.mail;

/** Sending (connecting or transmitting) failed. */
public class MailSendException extends MailException {

    public MailSendException(String msg, Throwable cause) {
        super(msg, cause);
    }
}
