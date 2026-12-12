// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import crypto from "crypto";
import logger from "../utils/logger.js";


class ChatController {
  /**
   * Get all chats for a specific user
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response with user's chats
   */
  async getUserChats(req, res) {
    try {
      const { userId } = req.params;

      // Validate userId
      if (!userId || isNaN(parseInt(userId))) {
        return res.status(400).json({
          status: false,
          message: "Invalid user ID",
          data: null,
        });
      }

      // Get all chats for the user
      const chats = await prisma.chat.findMany({
        where: {
          userId: parseInt(userId),
        },
        orderBy: {
          updatedAt: "desc",
        },
        include: {
          // Include all message threads for each chat
          messages: {
            orderBy: {
              createdAt: "asc",
            },
          },
          // Include model usage data to show which models were used in this chat
          usageRecords: {
            include: {
              aiModel: {
                select: {
                  name: true,
                  id: true,
                },
              },
            },
          },
        },
      });

      // Format the response data for better readability
      const formattedChats = chats.map((chat) => {
        // Get unique models used in this chat
        const models = [
          ...new Set(chat.usageRecords.map((record) => record.aiModel.name)),
        ];

        // Group messages by conversation threads
        const messageThreads = [];
        let currentThread = { user: null, responses: [] };

        // Group messages by userMessageId to identify threads
        const messageGroups = {};

        // First, find all user messages
        for (const message of chat.messages) {
          if (message.role === "user") {
            messageGroups[message.id] = {
              user: {
                content: message.content,
                createdAt: message.createdAt,
                id: message.id,
              },
              responses: [],
              hasMergedResponse: false,
            };
          }
        }

        // Then, add assistant responses
        for (const message of chat.messages) {
          if (message.role === "assistant") {
            // Find the most recent user message before this response
            const userMessageId = findPrecedingUserMessageId(
              chat.messages,
              message
            );

            if (userMessageId && messageGroups[userMessageId]) {
              // Check if this is a merged response
              if (message.metadata?.merged) {
                messageGroups[userMessageId].hasMergedResponse = true;
              }

              messageGroups[userMessageId].responses.push({
                id: message.id,
                content: message.content,
                createdAt: message.createdAt,
                modelName: message.metadata?.merged
                  ? "Merged Response"
                  : message.metadata?.modelName || "Unknown model",
                modelId: message.metadata?.modelId,
                merged: message.metadata?.merged || false,
              });
            }
          }
        }

        // Process message groups into threads - filter individual responses if there's a merged one
        Object.values(messageGroups).forEach((group) => {
          // If there's a merged response, only include the merged response
          if (group.hasMergedResponse) {
            group.responses = group.responses.filter(
              (response) => response.merged
            );
          }

          if (group.user) {
            messageThreads.push({
              user: group.user,
              responses: group.responses,
            });
          }
        });

        // Sort threads by user message creation time
        messageThreads.sort(
          (a, b) => new Date(a.user.createdAt) - new Date(b.user.createdAt)
        );

        // Get the most recent user message for preview
        const latestUserMessage = chat.messages
          .filter((m) => m.role === "user")
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];

        return {
          id: chat.id,
          createdAt: chat.createdAt,
          updatedAt: chat.updatedAt,
          previewMessage:
            latestUserMessage?.content?.substring(0, 100) || "No messages",
          models: models,
          modelCount: models.length,
          // Include the filtered message threads
          messageThreads: messageThreads,
        };
      });

      return res.status(200).json({
        status: true,
        message: "Chats retrieved successfully",
        data: formattedChats,
      });
    } catch (error) {
      logger.error("Error getting user chats:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve chats: " + error.message,
        data: null,
      });
    }
  }
  // async getSharedChat(req, res) {
  //   try {
  //     const { chatId } = req.params;

  //     // Validate chatId
  //     if (!chatId || isNaN(parseInt(chatId))) {
  //       return res.status(400).json({
  //         success: false,
  //         message: "Invalid chat ID provided",
  //       });
  //     }

  //     // Find the chat with its messages and related data
  //     const chat = await prisma.chat.findUnique({
  //       where: {
  //         id: parseInt(chatId),
  //       },
  //       include: {
  //         messages: {
  //           orderBy: {
  //             createdAt: "asc",
  //           },
  //           select: {
  //             id: true,
  //             content: true,
  //             role: true,
  //             createdAt: true,
  //             inputTokens: true,
  //             outputTokens: true,
  //             metadata: true,
  //             attachments: true,
  //           },
  //         },
  //         user: {
  //           select: {
  //             id: true,
  //             name: true,
  //             email: true,
  //           },
  //         },
  //         aiModel: {
  //           select: {
  //             id: true,
  //             name: true,
  //             model: true,
  //             key: true,
  //           },
  //         },
  //         Conversation: {
  //           select: {
  //             id: true,
  //             title: true,
  //             createdAt: true,
  //           },
  //         },
  //       },
  //     });

  //     // Check if chat exists
  //     if (!chat) {
  //       return res.status(404).json({
  //         success: false,
  //         message: "Chat not found",
  //       });
  //     }

  //     // Return the chat data with messages
  //     return res.status(200).json({
  //       success: true,
  //       data: {
  //         chat: {
  //           id: chat.id,
  //           createdAt: chat.createdAt,
  //           updatedAt: chat.updatedAt,
  //           conversation: chat.Conversation,
  //           aiModel: chat.aiModel,
  //           user: chat.user,
  //           messagesCount: chat.messages.length,
  //         },
  //         messages: chat.messages,
  //       },
  //     });
  //   } catch (error) {
  //     logger.error("Error fetching shared chat:", error);
  //     return res.status(500).json({
  //       success: false,
  //       message: "Internal server error",
  //       error:
  //         process.env.NODE_ENV === "development" ? error.message : undefined,
  //     });
  //   }
  // }
  async getSharedChat(req, res) {
    try {
      const { shareToken } = req.params;
      logger.debug("Incoming shareToken:", shareToken);
      const chat = await prisma.chat.findFirst({
        where: { shareToken },
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              content: true,
              role: true,
              createdAt: true,
              inputTokens: true,
              outputTokens: true,
              metadata: true,
              attachments: true,
            },
          },
          user: {
            select: {
              id: true,
              name: true,
            },
          },
          aiModel: {
            select: {
              id: true,
              name: true,
              model: true,
            },
          },
          Conversation: {
            select: {
              id: true,
              title: true,
              createdAt: true,
            },
          },
        },
      });

      if (!chat) {
        return res
          .status(404)
          .json({ success: false, message: "Chat not found" });
      }

      return res.status(200).json({
        success: true,
        data: {
          chat: {
            id: chat.id,
            createdAt: chat.createdAt,
            updatedAt: chat.updatedAt,
            conversation: chat.Conversation,
            aiModel: chat.aiModel,
            user: chat.user,
            messagesCount: chat.messages.length,
          },
          messages: chat.messages,
        },
      });
    } catch (error) {
      logger.error("Error fetching shared chat:", error);
      return res.status(500).json({
        success: false,
        message: "Internal server error",
        error:
          process.env.NODE_ENV === "development" ? error.message : undefined,
      });
    }
  }

  async generateShareToken(req, res) {
    const { chatId } = req.params;

    try {
      const chat = await prisma.chat.findUnique({
        where: { id: parseInt(chatId) },
      });

      if (!chat) {
        return res
          .status(404)
          .json({ success: false, message: "Chat not found" });
      }

      // Generate a random token if not already set
      if (!chat.shareToken) {
        const token = crypto.randomBytes(10).toString("hex");

        await prisma.chat.update({
          where: { id: chat.id },
          data: { shareToken: token },
        });

        return res.status(200).json({
          success: true,
          message: "Share token generated",
          shareUrl: `${process.env.FRONTEND_URL}/share/${token}`,
        });
      }

      // If already exists, reuse
      return res.status(200).json({
        success: true,
        message: "Share token already exists",
        shareUrl: `${process.env.FRONTEND_URL}/share/${chat.shareToken}`,
      });
    } catch (error) {
      logger.error("Error generating share token:", error);
      res
        .status(500)
        .json({ success: false, message: "Internal server error" });
    }
  }

  /**
   * Get a specific chat with all its messages
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response with chat details and messages
   */
  async getChatById(req, res) {
    try {
      const { chatId } = req.params;

      // Validate chatId
      if (!chatId || isNaN(parseInt(chatId))) {
        return res.status(400).json({
          status: false,
          message: "Invalid chat ID",
          data: null,
        });
      }

      // Get the chat with all its messages
      const chat = await prisma.chat.findUnique({
        where: {
          id: parseInt(chatId),
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
          messages: {
            orderBy: {
              createdAt: "asc",
            },
          },
          usageRecords: {
            include: {
              aiModel: {
                select: {
                  id: true,
                  name: true,
                  model: true,
                },
              },
            },
          },
        },
      });

      if (!chat) {
        return res.status(404).json({
          status: false,
          message: "Chat not found",
          data: null,
        });
      }

      // Get unique models used in this chat
      const modelsUsed = [
        ...new Set(
          chat.usageRecords.map((record) => ({
            id: record.aiModel.id,
            name: record.aiModel.name,
            model: record.aiModel.model,
          }))
        ),
      ];

      // Identify message threads with merged responses
      const messageThreads = {};
      let currentUserMessageId = null;

      // First pass: identify threads and find merged responses
      for (const message of chat.messages) {
        if (message.role === "user") {
          currentUserMessageId = message.id;
          messageThreads[currentUserMessageId] = {
            userMessage: message,
            responses: [],
            hasMergedResponse: false,
          };
        } else if (message.role === "assistant" && currentUserMessageId) {
          messageThreads[currentUserMessageId].responses.push(message);
          if (message.metadata?.merged) {
            messageThreads[currentUserMessageId].hasMergedResponse = true;
          }
        }
      }

      // Format and filter messages
      const formattedMessages = [];

      // Add all user messages
      for (const message of chat.messages) {
        if (message.role === "user") {
          formattedMessages.push(formatMessage(message));
        }
      }

      // Add assistant messages, filtering out individual responses when a merged one exists
      for (const threadId in messageThreads) {
        const thread = messageThreads[threadId];

        if (thread.hasMergedResponse) {
          // Only add the merged response
          for (const response of thread.responses) {
            if (response.metadata?.merged) {
              formattedMessages.push(formatMessage(response));
            }
          }
        } else {
          // Add all responses if no merged response
          for (const response of thread.responses) {
            formattedMessages.push(formatMessage(response));
          }
        }
      }

      // Sort messages by creation time
      formattedMessages.sort(
        (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
      );

      // Calculate total tokens used in this chat
      const totalTokensUsed = chat.usageRecords.reduce((sum, record) => {
        return sum + record.tokensCharged;
      }, 0);

      const response = {
        id: chat.id,
        user: chat.user,
        createdAt: chat.createdAt,
        updatedAt: chat.updatedAt,
        messages: formattedMessages,
        models: modelsUsed,
        totalTokensUsed: totalTokensUsed,
      };

      return res.status(200).json({
        status: true,
        message: "Chat retrieved successfully",
        data: response,
      });
    } catch (error) {
      logger.error("Error getting chat by ID:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve chat: " + error.message,
        data: null,
      });
    }
  }
}

/**
 * Helper function to find the most recent user message ID before a given assistant message
 * @param {Array} messages - All messages in the chat
 * @param {Object} assistantMessage - The assistant message to find a user message for
 * @returns {Number|null} - ID of the most recent user message or null
 */
function findPrecedingUserMessageId(messages, assistantMessage) {
  const assistantIndex = messages.findIndex(
    (m) => m.id === assistantMessage.id
  );
  if (assistantIndex <= 0) return null;

  for (let i = assistantIndex - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      return messages[i].id;
    }
  }

  return null;
}

/**
 * Helper function to format a message
 * @param {Object} message - Message object from database
 * @returns {Object} - Formatted message
 */
function formatMessage(message) {
  const { id, content, role, createdAt, inputTokens, outputTokens, metadata } =
    message;

  return {
    id,
    content,
    role,
    createdAt,
    inputTokens,
    outputTokens,
    metadata: metadata || {},
    // For backward compatibility with existing messages
    modelInfo: metadata?.merged
      ? "Merged Response"
      : metadata?.modelName || (role === "user" ? null : "Unknown model"),
  };
}

export default new ChatController();
