package stirling.software.SPDF.service.telegram;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import stirling.software.common.configuration.RuntimePathConfig;
import stirling.software.common.model.ApplicationProperties;

@ExtendWith(MockitoExtension.class)
class TelegramPipelineBotTest {

    @Mock private TgClient tgClient;
    @Mock private RuntimePathConfig runtimePathConfig;

    private ApplicationProperties.Telegram telegramProps;
    private TelegramPipelineBot bot;

    @BeforeEach
    void setUp() {
        telegramProps = new ApplicationProperties.Telegram();
        telegramProps.setBotToken("test-token");
        telegramProps.setBotUsername("test-bot");
        telegramProps.setEnableAllowUserIDs(false);
        telegramProps.setEnableAllowChannelIDs(false);

        bot = new TelegramPipelineBot(telegramProps, runtimePathConfig, tgClient);
    }

    private static TgClient.TgUpdate updateOf(TgClient.TgMessage message) {
        return new TgClient.TgUpdate(1, message, null);
    }

    private static TgClient.TgUpdate channelUpdateOf(TgClient.TgMessage message) {
        return new TgClient.TgUpdate(1, null, message);
    }

    private static TgClient.TgMessage message(
            TgClient.Chat chat,
            Long fromId,
            Long senderChatId,
            String text,
            TgClient.Document doc) {
        return new TgClient.TgMessage(1L, chat, fromId, senderChatId, text, doc);
    }

    // ---------------------------
    // register()
    // ---------------------------

    @Test
    void register_successfulRegistration() {
        bot.register();
        verify(tgClient).startPolling(any());
    }

    @Test
    void register_blankBotUsername_doesNotRegister() {
        telegramProps.setBotUsername("");
        bot = new TelegramPipelineBot(telegramProps, runtimePathConfig, tgClient);

        bot.register();
        verify(tgClient, never()).startPolling(any());
    }

    @Test
    void register_blankBotToken_doesNotRegister() {
        telegramProps.setBotToken("");
        bot = new TelegramPipelineBot(telegramProps, runtimePathConfig, tgClient);

        bot.register();
        verify(tgClient, never()).startPolling(any());
    }

    @Test
    void register_telegramApiException_doesNotThrow() {
        doThrow(new IllegalStateException("fail")).when(tgClient).startPolling(any());
        // Should not throw
        bot.register();
        verify(tgClient).startPolling(any());
    }

    // ---------------------------
    // handleUpdate() - message extraction
    // ---------------------------

    @Test
    void onUpdateReceived_noMessageNoChannelPost_returnsEarly() throws Exception {
        bot.handleUpdate(new TgClient.TgUpdate(1, null, null));
        verify(tgClient, never()).sendMessage(anyLong(), anyString());
    }

    @Test
    void onUpdateReceived_unsupportedChatType_returnsEarly() throws Exception {
        TgClient.TgMessage message =
                message(new TgClient.Chat(1L, "unknown_type"), null, null, null, null);

        bot.handleUpdate(updateOf(message));
        verify(tgClient, never()).sendMessage(anyLong(), anyString());
    }

    @Test
    void onUpdateReceived_nullChat_returnsEarly() throws Exception {
        bot.handleUpdate(updateOf(message(null, null, null, null, null)));
        verify(tgClient, never()).sendMessage(anyLong(), anyString());
    }

    // ---------------------------
    // handleUpdate() - /start command
    // ---------------------------

    @Test
    void onUpdateReceived_startCommand_sendsWelcome() throws Exception {
        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "private"), null, null, "/start", null);

        bot.handleUpdate(updateOf(message));

        verify(tgClient).sendMessage(eq(123L), argThat((String text) -> text.contains("Welcome")));
    }

    // ---------------------------
    // handleUpdate() - no document, feedback message
    // ---------------------------

    @Test
    void onUpdateReceived_noDocumentPrivateChat_sendsNoValidDocumentMessage() throws Exception {
        TgClient.TgMessage message =
                message(new TgClient.Chat(456L, "private"), null, null, null, null);

        bot.handleUpdate(updateOf(message));

        verify(tgClient)
                .sendMessage(eq(456L), argThat((String text) -> text.contains("No valid file")));
    }

    @Test
    void onUpdateReceived_noDocumentChannelFeedbackDisabled_noMessage() throws Exception {
        telegramProps.getFeedback().getChannel().setNoValidDocument(false);

        TgClient.TgMessage message =
                message(new TgClient.Chat(1L, "channel"), null, null, null, null);

        bot.handleUpdate(channelUpdateOf(message));

        verify(tgClient, never()).sendMessage(anyLong(), anyString());
    }

    // ---------------------------
    // Authorization - user access
    // ---------------------------

    @Test
    void onUpdateReceived_userIdFilterEnabled_unauthorizedUser_rejected() throws Exception {
        telegramProps.setEnableAllowUserIDs(true);
        telegramProps.setAllowUserIDs(List.of(999L));

        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "private"), 111L, null, null, null);

        bot.handleUpdate(updateOf(message));

        verify(tgClient)
                .sendMessage(eq(123L), argThat((String text) -> text.contains("not authorized")));
    }

    @Test
    void onUpdateReceived_userIdFilterEnabled_authorizedUser_proceeds() throws Exception {
        telegramProps.setEnableAllowUserIDs(true);
        telegramProps.setAllowUserIDs(List.of(111L));

        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "private"), 111L, null, null, null);

        bot.handleUpdate(updateOf(message));

        // Should get past authorization and reach the "no valid document" message
        verify(tgClient)
                .sendMessage(eq(123L), argThat((String text) -> text.contains("No valid file")));
    }

    @Test
    void onUpdateReceived_userIdFilterEnabled_emptyAllowList_allowsAll() throws Exception {
        telegramProps.setEnableAllowUserIDs(true);
        telegramProps.setAllowUserIDs(new ArrayList<>());

        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "private"), null, null, null, null);

        bot.handleUpdate(updateOf(message));

        // Empty allow list = allow all, so we should reach "no valid file" message
        verify(tgClient)
                .sendMessage(eq(123L), argThat((String text) -> text.contains("No valid file")));
    }

    // ---------------------------
    // Authorization - channel access
    // ---------------------------

    @Test
    void onUpdateReceived_channelIdFilterEnabled_unauthorizedChannel_rejected() throws Exception {
        telegramProps.setEnableAllowChannelIDs(true);
        telegramProps.setAllowChannelIDs(List.of(999L));

        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "channel"), null, 111L, null, null);

        bot.handleUpdate(channelUpdateOf(message));

        verify(tgClient)
                .sendMessage(eq(123L), argThat((String text) -> text.contains("not authorized")));
    }

    // ---------------------------
    // Authorization - groups always allowed
    // ---------------------------

    @Test
    void onUpdateReceived_groupChat_alwaysAuthorized() throws Exception {
        telegramProps.setEnableAllowUserIDs(true);
        telegramProps.setEnableAllowChannelIDs(true);

        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "group"), null, null, null, null);

        bot.handleUpdate(updateOf(message));

        // Groups are always authorized, so should reach "no valid file"
        verify(tgClient)
                .sendMessage(eq(123L), argThat((String text) -> text.contains("No valid file")));
    }

    // ---------------------------
    // handleIncomingFile - unsupported MIME type
    // ---------------------------

    @Test
    void onUpdateReceived_unsupportedMimeType_sendsUnsupportedMessage() throws Exception {
        TgClient.Document document =
                new TgClient.Document("file-id", "uniq", "x.png", "image/png", 10L);
        TgClient.TgMessage message =
                message(new TgClient.Chat(123L, "private"), null, null, null, document);

        bot.handleUpdate(updateOf(message));

        verify(tgClient)
                .sendMessage(
                        eq(123L), argThat((String text) -> text.contains("Unsupported MIME type")));
    }

    // ---------------------------
    // getBotUsername
    // ---------------------------

    @Test
    void getBotUsername_returnsConfiguredName() {
        assertEquals("test-bot", bot.getBotUsername());
    }

    // ---------------------------
    // channelPost extraction
    // ---------------------------

    @Test
    void onUpdateReceived_channelPost_extractedCorrectly() throws Exception {
        TgClient.TgMessage message =
                message(new TgClient.Chat(789L, "channel"), null, null, null, null);

        bot.handleUpdate(channelUpdateOf(message));

        // Channel post was extracted and processed (reached no valid doc feedback)
        verify(tgClient).sendMessage(anyLong(), anyString());
    }
}
