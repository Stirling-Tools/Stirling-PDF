package stirling.software.proprietary.mail;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;

import jakarta.activation.DataHandler;
import jakarta.activation.DataSource;
import jakarta.activation.FileTypeMap;
import jakarta.mail.BodyPart;
import jakarta.mail.Message;
import jakarta.mail.MessagingException;
import jakarta.mail.Part;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeBodyPart;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;
import jakarta.mail.internet.MimePart;
import jakarta.mail.internet.MimeUtility;

import stirling.software.common.io.InputStreamSource;

/** Populates a {@link MimeMessage}, with the multipart layouts of Spring's MimeMessageHelper. */
public class MimeMessageHelper {

    public static final int MULTIPART_MODE_NO = 0;
    public static final int MULTIPART_MODE_MIXED = 1;
    public static final int MULTIPART_MODE_RELATED = 2;
    public static final int MULTIPART_MODE_MIXED_RELATED = 3;

    private final MimeMessage mimeMessage;
    private final String encoding;
    private MimeMultipart rootMimeMultipart;
    private MimeMultipart mimeMultipart;

    public MimeMessageHelper(MimeMessage mimeMessage) {
        this(mimeMessage, null);
    }

    public MimeMessageHelper(MimeMessage mimeMessage, String encoding) {
        this.mimeMessage = mimeMessage;
        this.encoding = encoding != null ? encoding : defaultEncoding(mimeMessage);
    }

    public MimeMessageHelper(MimeMessage mimeMessage, boolean multipart) throws MessagingException {
        this(mimeMessage, multipart, null);
    }

    public MimeMessageHelper(MimeMessage mimeMessage, boolean multipart, String encoding)
            throws MessagingException {
        this(mimeMessage, multipart ? MULTIPART_MODE_MIXED_RELATED : MULTIPART_MODE_NO, encoding);
    }

    public MimeMessageHelper(MimeMessage mimeMessage, int multipartMode) throws MessagingException {
        this(mimeMessage, multipartMode, null);
    }

    public MimeMessageHelper(MimeMessage mimeMessage, int multipartMode, String encoding)
            throws MessagingException {
        this(mimeMessage, encoding);
        createMimeMultiparts(mimeMessage, multipartMode);
    }

    private static String defaultEncoding(MimeMessage message) {
        return message instanceof JavaMailSenderImpl.EncodingMimeMessage m
                ? m.defaultEncoding
                : null;
    }

    private void createMimeMultiparts(MimeMessage message, int mode) throws MessagingException {
        switch (mode) {
            case MULTIPART_MODE_NO -> {}
            case MULTIPART_MODE_MIXED -> {
                MimeMultipart mixed = new MimeMultipart("mixed");
                message.setContent(mixed);
                rootMimeMultipart = mixed;
                mimeMultipart = mixed;
            }
            case MULTIPART_MODE_RELATED -> {
                MimeMultipart related = new MimeMultipart("related");
                message.setContent(related);
                rootMimeMultipart = related;
                mimeMultipart = related;
            }
            case MULTIPART_MODE_MIXED_RELATED -> {
                MimeMultipart root = new MimeMultipart("mixed");
                message.setContent(root);
                MimeMultipart related = new MimeMultipart("related");
                MimeBodyPart relatedBodyPart = new MimeBodyPart();
                relatedBodyPart.setContent(related);
                root.addBodyPart(relatedBodyPart);
                rootMimeMultipart = root;
                mimeMultipart = related;
            }
            default -> throw new IllegalArgumentException("Only multipart modes 0-3 are supported");
        }
    }

    public MimeMessage getMimeMessage() {
        return mimeMessage;
    }

    public boolean isMultipart() {
        return rootMimeMultipart != null;
    }

    public void setFrom(String from) throws MessagingException {
        mimeMessage.setFrom(parseAddress(from));
    }

    public void setTo(String to) throws MessagingException {
        mimeMessage.setRecipient(Message.RecipientType.TO, parseAddress(to));
    }

    public void addTo(String to) throws MessagingException {
        mimeMessage.addRecipient(Message.RecipientType.TO, parseAddress(to));
    }

    public void addCc(String cc) throws MessagingException {
        mimeMessage.addRecipient(Message.RecipientType.CC, parseAddress(cc));
    }

    public void addBcc(String bcc) throws MessagingException {
        mimeMessage.addRecipient(Message.RecipientType.BCC, parseAddress(bcc));
    }

    public void setReplyTo(String replyTo) throws MessagingException {
        mimeMessage.setReplyTo(new InternetAddress[] {parseAddress(replyTo)});
    }

    public void setSubject(String subject) throws MessagingException {
        if (encoding != null) {
            mimeMessage.setSubject(subject, encoding);
        } else {
            mimeMessage.setSubject(subject);
        }
    }

    public void setText(String text) throws MessagingException {
        setText(text, false);
    }

    public void setText(String text, boolean html) throws MessagingException {
        MimePart part;
        if (isMultipart()) {
            part = mainPart();
        } else {
            part = mimeMessage;
        }
        if (html) {
            part.setContent(text, "text/html" + (encoding != null ? ";charset=" + encoding : ""));
        } else if (encoding != null) {
            part.setText(text, encoding);
        } else {
            part.setText(text);
        }
    }

    private MimeBodyPart mainPart() throws MessagingException {
        for (int i = 0; i < mimeMultipart.getCount(); i++) {
            BodyPart bp = mimeMultipart.getBodyPart(i);
            if (bp.getFileName() == null) {
                return (MimeBodyPart) bp;
            }
        }
        MimeBodyPart body = new MimeBodyPart();
        mimeMultipart.addBodyPart(body);
        return body;
    }

    public void addInline(String contentId, InputStreamSource source, String contentType)
            throws MessagingException {
        requireMultipart();
        MimeBodyPart part = new MimeBodyPart();
        part.setDisposition(Part.INLINE);
        part.setContentID("<" + contentId + ">");
        part.setDataHandler(new DataHandler(dataSource(source, contentType, "inline")));
        mimeMultipart.addBodyPart(part);
    }

    public void addAttachment(String attachmentFilename, InputStreamSource source)
            throws MessagingException {
        String contentType = FileTypeMap.getDefaultFileTypeMap().getContentType(attachmentFilename);
        addAttachment(attachmentFilename, source, contentType);
    }

    public void addAttachment(
            String attachmentFilename, InputStreamSource source, String contentType)
            throws MessagingException {
        requireMultipart();
        MimeBodyPart part = new MimeBodyPart();
        part.setDisposition(Part.ATTACHMENT);
        try {
            part.setFileName(MimeUtility.encodeText(attachmentFilename, encoding, null));
        } catch (UnsupportedEncodingException e) {
            throw new MessagingException("Failed to encode attachment filename", e);
        }
        part.setDataHandler(new DataHandler(dataSource(source, contentType, attachmentFilename)));
        rootMimeMultipart.addBodyPart(part);
    }

    private void requireMultipart() {
        if (!isMultipart()) {
            throw new IllegalStateException(
                    "Not in multipart mode - create an appropriate MimeMessageHelper via a"
                            + " constructor that takes a 'multipart' flag");
        }
    }

    /** Buffers the source once, so the part can be written any number of times. */
    private static DataSource dataSource(InputStreamSource source, String contentType, String name)
            throws MessagingException {
        byte[] bytes;
        try (InputStream in = source.getInputStream()) {
            bytes = in.readAllBytes();
        } catch (IOException e) {
            throw new MessagingException("Failed to read attachment content", e);
        }
        return new DataSource() {
            @Override
            public InputStream getInputStream() {
                return new ByteArrayInputStream(bytes);
            }

            @Override
            public OutputStream getOutputStream() {
                throw new UnsupportedOperationException("Read-only jakarta.activation.DataSource");
            }

            @Override
            public String getContentType() {
                return contentType;
            }

            @Override
            public String getName() {
                return name;
            }
        };
    }

    private InternetAddress parseAddress(String address) throws MessagingException {
        InternetAddress[] parsed = InternetAddress.parse(address);
        if (parsed.length != 1) {
            throw new jakarta.mail.internet.AddressException("Illegal address", address);
        }
        InternetAddress result = parsed[0];
        result.validate();
        return result;
    }
}
