package stirling.software.SPDF.service.telegram;

import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;

import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;

/**
 * Additional gap tests for {@link TelegramPipelineBot}. The {@link TgClient} boundary is mocked so
 * no network traffic occurs. File handling uses an on-disk {@link TempDir} inbox.
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
class TelegramPipelineBotMoreTest {

    @Mock private TgClient tgClient;
    @Mock private RuntimePathConfig runtimePathConfig;

    @TempDir Path watchedRoot;
    @TempDir Path finishedRoot;

    private ApplicationProperties applicationProperties;
    private ApplicationProperties.Telegram telegramProps;
    private TelegramPipelineBot bot;

    @BeforeEach
    void setUp() {
        applicationProperties = new ApplicationProperties();
        telegramProps = new ApplicationProperties.Telegram();
        telegramProps.setBotToken("test-token");
        telegramProps.setBotUsername("test-bot");
        telegramProps.setEnableAllowUserIDs(false);
        telegramProps.setEnableAllowChannelIDs(false);
        telegramProps.setPipelineInboxFolder("telegram");
        telegramProps.setCustomFolderSuffix(false);
        applicationProperties.setTelegram(telegramProps);

        when(runtimePathConfig.getPipelineWatchedFoldersPath()).thenReturn(watchedRoot.toString());
        when(runtimePathConfig.getPipelineFinishedFoldersPath())
                .thenReturn(finishedRoot.toString());

        bot = new TelegramPipelineBot(telegramProps, runtimePathConfig, tgClient);
    }

    private TgClient.TgUpdate textUpdate(String text, String chatType, long chatId) {
        return new TgClient.TgUpdate(
                1,
                new TgClient.TgMessage(
                        1L, new TgClient.Chat(chatId, chatType), null, null, text, null),
                null);
    }

    private TgClient.TgUpdate documentUpdate(String mimeType, String fileName, long chatId) {
        return new TgClient.TgUpdate(
                1,
                new TgClient.TgMessage(
                        1L,
                        new TgClient.Chat(chatId, "private"),
                        null,
                        null,
                        null,
                        new TgClient.Document("file-id-123", "uniq-123", fileName, mimeType, 4L)),
                null);
    }

    private Path inboxFolder() {
        return watchedRoot.resolve("telegram");
    }

    private void writeJsonInInbox() throws Exception {
        Path inbox = inboxFolder();
        Files.createDirectories(inbox);
        Files.write(inbox.resolve("config.json"), "{}".getBytes(StandardCharsets.UTF_8));
    }

    @Nested
    @DisplayName("text command routing")
    class TextCommands {

        @Test
        @DisplayName("unknown text command falls through to the no-valid-file feedback")
        void unknownText_sendsNoValidFile() throws Exception {
            bot.handleUpdate(textUpdate("/help", "private", 100L));

            verify(tgClient)
                    .sendMessage(
                            eq(100L), argThat((String text) -> text.contains("No valid file")));
        }

        @Test
        @DisplayName("arbitrary text falls through to the no-valid-file feedback")
        void arbitraryText_sendsNoValidFile() throws Exception {
            bot.handleUpdate(textUpdate("hello bot", "private", 101L));

            verify(tgClient, atLeastOnce()).sendMessage(anyLong(), anyString());
        }
    }

    @Nested
    @DisplayName("handleIncomingFile - pre-download guards")
    class PreDownloadGuards {

        @Test
        @DisplayName("missing JSON config sends the contact-administrator message")
        void noJsonConfig_sendsAdminMessage() throws Exception {
            // No json written to the inbox folder.

            bot.handleUpdate(documentUpdate("application/pdf", "doc.pdf", 200L));

            verify(tgClient)
                    .sendMessage(
                            eq(200L),
                            argThat((String text) -> text.contains("No JSON configuration")));
        }

        @Test
        @DisplayName("uppercase PDF mime type is accepted and passes the mime guard")
        void uppercaseMime_passesGuard() throws Exception {
            // No json config -> still stops at the JSON guard, proving the mime guard passed.

            bot.handleUpdate(documentUpdate("APPLICATION/PDF", "doc.pdf", 201L));

            verify(tgClient)
                    .sendMessage(
                            eq(201L),
                            argThat((String text) -> text.contains("No JSON configuration")));
        }

        @Test
        @DisplayName("null mime type skips the mime guard and reaches the JSON guard")
        void nullMime_reachesJsonGuard() throws Exception {

            bot.handleUpdate(documentUpdate(null, "doc.pdf", 202L));

            verify(tgClient)
                    .sendMessage(
                            eq(202L),
                            argThat((String text) -> text.contains("No JSON configuration")));
        }
    }

    @Nested
    @DisplayName("handleIncomingFile - processing and error replies")
    class ProcessingAndErrors {

        @Test
        @DisplayName("with config present, processing message is sent then GetFile failure errors")
        void processingThenTelegramError() throws Exception {
            writeJsonInInbox();
            // getFile fails -> caught as TgApiException -> error reply.
            when(tgClient.getFile(anyString()))
                    .thenThrow(new TgClient.TgApiException(400, "get file failed", null));

            bot.handleUpdate(documentUpdate("application/pdf", "doc.pdf", 300L));

            // "File received. Starting processing..." processing feedback was sent.
            verify(tgClient)
                    .sendMessage(
                            eq(300L),
                            argThat((String text) -> text.contains("Starting processing")));
            // The Telegram API error reply was sent.
            verify(tgClient)
                    .sendMessage(
                            eq(300L),
                            argThat((String text) -> text.contains("Telegram API error")));
        }

        @Test
        @DisplayName("processing feedback disabled for user suppresses the processing message")
        void processingFeedbackDisabled_noProcessingMessage() throws Exception {
            writeJsonInInbox();
            telegramProps.getFeedback().getUser().setProcessing(false);
            when(tgClient.getFile(anyString()))
                    .thenThrow(new TgClient.TgApiException(400, "get file failed", null));

            bot.handleUpdate(documentUpdate("application/pdf", "doc.pdf", 301L));

            verify(tgClient, never())
                    .sendMessage(
                            eq(301L),
                            argThat((String text) -> text.contains("Starting processing")));
        }

        @Test
        @DisplayName("GetFile returning null path raises an IO error reply")
        void getFileNullPath_sendsIoError() throws Exception {
            writeJsonInInbox();
            // Telegram returns a file with no path -> IOException -> IO error reply.
            when(tgClient.getFile(anyString()))
                    .thenReturn(new TgClient.TgFile("file-id-123", "uniq-123", null, 0L));

            bot.handleUpdate(documentUpdate("application/pdf", "doc.pdf", 302L));

            verify(tgClient)
                    .sendMessage(eq(302L), argThat((String text) -> text.contains("IO error")));
        }
    }
}
