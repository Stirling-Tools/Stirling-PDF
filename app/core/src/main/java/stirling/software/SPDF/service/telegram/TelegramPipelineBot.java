package stirling.software.SPDF.service.telegram;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import org.apache.commons.io.FilenameUtils;
import org.apache.commons.lang3.StringUtils;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;

import lombok.extern.slf4j.Slf4j;

import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;

/**
 * Telegram bot that processes incoming files through a defined pipeline.
 *
 * @since 2.2.x
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "telegram", name = "enabled", havingValue = "true")
public class TelegramPipelineBot {

    private static final String CHAT_PRIVATE = "private";
    private static final String CHAT_GROUP = "group";
    private static final String CHAT_SUPERGROUP = "supergroup";
    private static final String CHAT_CHANNEL = "channel";

    private static final Set<String> SUPPORTED_CHAT_TYPES =
            Set.of(CHAT_PRIVATE, CHAT_GROUP, CHAT_SUPERGROUP, CHAT_CHANNEL);

    private static final Set<String> ALLOWED_MIME_TYPES = Set.of("application/pdf");

    private final Object pipelinePollMonitor = new Object();

    private final ApplicationProperties.Telegram telegramProperties;
    private final RuntimePathConfig runtimePathConfig;
    private final TgClient tgClient;

    public TelegramPipelineBot(
            ApplicationProperties applicationProperties, RuntimePathConfig runtimePathConfig) {
        this(
                applicationProperties.getTelegram(),
                runtimePathConfig,
                new TgClient(applicationProperties.getTelegram().getBotToken()));
    }

    /** Transport-injecting constructor for tests. */
    TelegramPipelineBot(
            ApplicationProperties.Telegram telegramProperties,
            RuntimePathConfig runtimePathConfig,
            TgClient tgClient) {
        this.telegramProperties = telegramProperties;
        this.runtimePathConfig = runtimePathConfig;
        this.tgClient = tgClient;
    }

    @PostConstruct
    public void register() {
        if (StringUtils.isAnyBlank(getBotUsername(), telegramProperties.getBotToken())) {
            log.warn("Telegram bot disabled because botToken or botUsername is not configured");
            return;
        }
        try {
            tgClient.startPolling(this::onUpdates);
            log.info("Telegram pipeline bot registered as {}", getBotUsername());
        } catch (Exception e) {
            log.error("Failed to register Telegram bot", e);
        }
    }

    @PreDestroy
    public void shutdown() {
        tgClient.close();
    }

    void onUpdates(List<TgClient.TgUpdate> updates) {
        for (TgClient.TgUpdate update : updates) {
            handleUpdate(update);
        }
    }

    void handleUpdate(TgClient.TgUpdate update) {
        TgClient.TgMessage message = update.effectiveMessage();
        if (message == null) {
            return;
        }

        TgClient.Chat chat = message.chat();
        if (chat == null || !isSupportedChatType(chat.type())) {
            log.info(
                    "Ignoring message {}, unsupported chat type {}",
                    message.messageId(),
                    chat != null ? chat.type() : "null");
            return;
        }

        if (!isAuthorized(message, chat)) {
            return;
        }

        if ("/start".equals(message.text())) {
            sendMessage(
                    chat.id(),
                    """
                    Welcome to the SPDF Telegram Bot!

                    To get started, please send me a PDF document that you would like to process.
                    Make sure the document is in PDF format.

                    Once I receive your document, I'll begin processing it through the pipeline.
                    """);
            return;
        }

        if (message.document() != null) {
            handleIncomingFile(message);
            return;
        }
        if (feedback(FeedbackEnum.NO_VALID_DOCUMENT, chat.type())) {
            sendMessage(
                    chat.id(),
                    "No valid file found in the message. Please send a document to process.");
        }
    }

    private boolean feedback(FeedbackEnum feedbackEnum, String chatType) {
        return switch (feedbackEnum) {
            case NO_VALID_DOCUMENT ->
                    switch (chatType) {
                        case CHAT_CHANNEL ->
                                telegramProperties.getFeedback().getChannel().getNoValidDocument();
                        case CHAT_PRIVATE ->
                                telegramProperties.getFeedback().getUser().getNoValidDocument();
                        default -> true;
                    };
            case ERROR_MESSAGE ->
                    switch (chatType) {
                        case CHAT_CHANNEL ->
                                telegramProperties.getFeedback().getChannel().getErrorMessage();
                        case CHAT_PRIVATE ->
                                telegramProperties.getFeedback().getUser().getErrorMessage();
                        default -> true;
                    };
            case ERROR_PROCESSING ->
                    switch (chatType) {
                        case CHAT_CHANNEL ->
                                telegramProperties.getFeedback().getChannel().getErrorProcessing();
                        case CHAT_PRIVATE ->
                                telegramProperties.getFeedback().getUser().getErrorProcessing();
                        default -> true;
                    };
            case PROCESSING ->
                    switch (chatType) {
                        case CHAT_CHANNEL ->
                                telegramProperties.getFeedback().getChannel().getProcessing();
                        case CHAT_PRIVATE ->
                                telegramProperties.getFeedback().getUser().getProcessing();
                        default -> true;
                    };
            default -> true;
        };
    }

    // ---------------------------
    // Message Extraction / Chat Type
    // ---------------------------

    private boolean isSupportedChatType(String type) {
        return type != null && SUPPORTED_CHAT_TYPES.contains(type);
    }

    // ---------------------------
    // Authorization
    // ---------------------------

    private boolean isAuthorized(TgClient.TgMessage message, TgClient.Chat chat) {
        if (!(telegramProperties.getEnableAllowUserIDs()
                || telegramProperties.getEnableAllowChannelIDs())) {
            return true;
        }

        return switch (chat.type()) {
            case CHAT_CHANNEL -> checkChannelAccess(message, chat);
            case CHAT_PRIVATE -> checkUserAccess(message, chat);
            case CHAT_GROUP, CHAT_SUPERGROUP -> true; // groups allowed by default
            default -> false;
        };
    }

    private boolean checkUserAccess(TgClient.TgMessage message, TgClient.Chat chat) {
        if (!telegramProperties.getEnableAllowUserIDs()) return true;

        Long fromId = message.fromId();
        List<Long> allow = telegramProperties.getAllowUserIDs();

        if (allow.isEmpty()) {
            log.warn("No allowed user IDs configured - allowing all users.");
            return true;
        }

        if (fromId == null || !allow.contains(fromId)) {
            log.info(
                    "Rejecting user {} in private chat {}",
                    fromId != null ? fromId : "unknown",
                    chat.id());
            if (feedback(FeedbackEnum.ERROR_MESSAGE, chat.type())) {
                sendMessage(chat.id(), "You are not authorized to use this bot.");
            }
            return false;
        }

        return true;
    }

    private boolean checkChannelAccess(TgClient.TgMessage message, TgClient.Chat chat) {
        if (!telegramProperties.getEnableAllowChannelIDs()) return true;

        Long senderChatId = message.senderChatId();
        List<Long> allow = telegramProperties.getAllowChannelIDs();

        if (allow.isEmpty()) {
            log.warn("No allowed channel IDs configured - allowing all channels.");
            return true;
        }

        if (senderChatId == null || !allow.contains(senderChatId)) {
            log.info(
                    "Rejecting channel {} in chat {}",
                    senderChatId != null ? senderChatId : "unknown",
                    chat.id());
            if (feedback(FeedbackEnum.ERROR_MESSAGE, chat.type())) {
                sendMessage(chat.id(), "This channel is not authorized to use this bot.");
            }
            return false;
        }

        return true;
    }

    // ---------------------------
    // File Handling
    // ---------------------------

    private void handleIncomingFile(TgClient.TgMessage message) {
        long chatId = message.chat().id();
        TgClient.Document doc = message.document();
        String chatType = message.chat().type();

        if (doc.mimeType() != null && !ALLOWED_MIME_TYPES.contains(doc.mimeType().toLowerCase())) {
            if (feedback(FeedbackEnum.NO_VALID_DOCUMENT, chatType)) {
                sendMessage(
                        chatId,
                        "Unsupported MIME type: "
                                + doc.mimeType()
                                + "\nAllowed: "
                                + String.join(", ", ALLOWED_MIME_TYPES));
            }
            return;
        }

        if (!hasJsonConfig(chatId)) {
            if (feedback(FeedbackEnum.ERROR_PROCESSING, chatType)) {
                sendMessage(
                        chatId,
                        "No JSON configuration file found in the pipeline inbox folder. Please"
                                + " contact the administrator.");
            }
            return;
        }

        try {
            if (!CHAT_CHANNEL.equalsIgnoreCase(chatType)
                    && feedback(FeedbackEnum.PROCESSING, chatType)) {
                sendMessage(chatId, "File received. Starting processing...");
            }

            PipelineFileInfo info = downloadMessageFile(message);
            List<Path> outputs = waitForPipelineOutputs(info);

            if (outputs.isEmpty()) {
                if (feedback(FeedbackEnum.ERROR_PROCESSING, chatType)) {
                    sendMessage(
                            chatId,
                            "No results were found in the pipeline output folder. Check"
                                    + " configuration.");
                }
                return;
            }

            for (Path file : outputs) {
                tgClient.sendDocument(chatId, file, file.getFileName().toString(), null);
            }

        } catch (TgClient.TgApiException e) {
            log.error("Telegram API error", e);
            if (feedback(FeedbackEnum.ERROR_MESSAGE, chatType)) {
                sendMessage(chatId, "Telegram API error occurred.");
            }
        } catch (IOException e) {
            log.error("IO error", e);
            if (feedback(FeedbackEnum.ERROR_MESSAGE, chatType)) {
                sendMessage(chatId, "An IO error occurred.");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("Interrupted", e);
            if (feedback(FeedbackEnum.ERROR_MESSAGE, chatType)) {
                sendMessage(chatId, "An IO error occurred.");
            }
        } catch (Exception e) {
            log.error("Unexpected error", e);
            if (feedback(FeedbackEnum.ERROR_MESSAGE, chatType)) {
                sendMessage(chatId, "Unexpected error occurred.");
            }
        }
    }

    private PipelineFileInfo downloadMessageFile(TgClient.TgMessage message)
            throws IOException, InterruptedException {
        TgClient.Document document = message.document();
        String filename = document.fileName();
        String name =
                StringUtils.isNotBlank(filename) ? filename : document.fileUniqueId() + ".bin";

        return downloadFile(document.fileId(), name, message);
    }

    private PipelineFileInfo downloadFile(
            String fileId, String originalName, TgClient.TgMessage message)
            throws IOException, InterruptedException {

        long chatId = message.chat().id();

        Path inboxFolder = getInboxFolder(chatId);

        TgClient.TgFile tgFile = tgClient.getFile(fileId);

        if (tgFile == null || StringUtils.isBlank(tgFile.filePath())) {
            throw new IOException("Telegram did not return a file path.");
        }

        String base = FilenameUtils.getBaseName(originalName) + "-" + UUID.randomUUID();
        String ext = FilenameUtils.getExtension(originalName);
        String outFile = ext.isBlank() ? base : base + "." + ext;

        Path targetFile = inboxFolder.resolve(outFile);

        tgClient.downloadFilePath(tgFile.filePath(), targetFile);

        log.info("Saved Telegram file {} to {}", originalName, targetFile);
        return new PipelineFileInfo(targetFile, base, Instant.now());
    }

    // ---------------------------
    // Inbox-Ordner & JSON-Check
    // ---------------------------

    private Path getInboxFolder(Long chatId) throws IOException {
        Path baseInbox =
                Path.of(
                        runtimePathConfig.getPipelineWatchedFoldersPath(),
                        telegramProperties.getPipelineInboxFolder());

        Files.createDirectories(baseInbox);

        Path inboxFolder =
                telegramProperties.getCustomFolderSuffix()
                        ? baseInbox.resolve(chatId.toString())
                        : baseInbox;

        Files.createDirectories(inboxFolder);

        return inboxFolder;
    }

    private boolean hasJsonConfig(Long chatId) {
        try {
            Path inboxFolder = getInboxFolder(chatId);
            try (Stream<Path> s = Files.list(inboxFolder)) {
                return s.anyMatch(p -> p.toString().endsWith(".json"));
            }
        } catch (IOException e) {
            log.error("Failed to check JSON config for chat {}", chatId, e);
            return false;
        }
    }

    // ---------------------------
    // Pipeline polling
    // ---------------------------

    private List<Path> waitForPipelineOutputs(PipelineFileInfo info) throws IOException {

        Path finishedDir = Path.of(runtimePathConfig.getPipelineFinishedFoldersPath());
        Files.createDirectories(finishedDir);

        Instant start = info.savedAt();
        Duration timeout = Duration.ofSeconds(telegramProperties.getProcessingTimeoutSeconds());
        Duration poll = Duration.ofMillis(telegramProperties.getPollingIntervalMillis());
        List<Path> results = new ArrayList<>();

        while (Duration.between(start, Instant.now()).compareTo(timeout) <= 0) {
            try (Stream<Path> s = Files.list(finishedDir)) {
                results =
                        s.filter(Files::isRegularFile)
                                .filter(path -> matchesBaseName(info.uniqueBaseName(), path))
                                .filter(path -> isNewerThan(path, start))
                                .sorted(Comparator.comparing(Path::toString))
                                .toList();
            }

            if (!results.isEmpty()) {
                break;
            }

            synchronized (pipelinePollMonitor) {
                try {
                    pipelinePollMonitor.wait(poll.toMillis());
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }

        return results;
    }

    private boolean matchesBaseName(String base, Path file) {
        return file.getFileName().toString().contains(base);
    }

    private boolean isNewerThan(Path path, Instant since) {
        try {
            return Files.getLastModifiedTime(path).toInstant().isAfter(since);
        } catch (IOException e) {
            log.info("Could not read modification time for {}", path);
            return false;
        }
    }

    // ---------------------------
    // Messaging
    // ---------------------------

    private void sendMessage(Long chatId, String text) {
        if (chatId == null) return;

        try {
            tgClient.sendMessage(chatId, text);
        } catch (TgClient.TgApiException e) {
            log.warn("Failed to send message to {}", chatId, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.warn("Interrupted while sending message to {}", chatId, e);
        } catch (IOException e) {
            log.warn("Failed to send message to {}", chatId, e);
        }
    }

    private record PipelineFileInfo(Path originalFile, String uniqueBaseName, Instant savedAt) {}

    public String getBotUsername() {
        return telegramProperties.getBotUsername();
    }
}
