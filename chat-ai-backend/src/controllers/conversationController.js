// Shared client: retries when a sleeping Neon database wakes up
import prisma from "../config/prisma.js";
import logger from "../utils/logger.js";

class ConversationController {
  /**
   * Get all conversations for a specific user with complete message data
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response with user's conversations and complete message data
   */

  async getUserConversations(req, res) {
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

      // Get all conversations for the user with complete data
      const conversations = await prisma.conversation.findMany({
        where: {
          userId: parseInt(userId),
        },
        orderBy: {
          updatedAt: "desc",
        },
        include: {
          // Include all chats for each conversation
          chats: {
            orderBy: {
              updatedAt: "desc",
            },
            include: {
              // Include all messages for each chat
              messages: {
                orderBy: {
                  createdAt: "asc", // Order by creation time ascending so conversations flow naturally
                },
              },
              // Include AI model used for the chat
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

      // Format the response data to match getResponse structure
      const formattedConversations = conversations.map((conversation) => {
        // Format all chats in this conversation
        const formattedChats = conversation.chats.map((chat) => {
          // Group messages by content thread
          const userMessages = chat.messages.filter(
            (msg) => msg.role === "user"
          );

          // Format messages to include metadata about model, merge status, etc.
          const formattedMessages = chat.messages.map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt,
            isEdited: message.metadata?.edited === true,
            isStopped: message.metadata?.stopped === true,
            modelInfo:
              message.role === "assistant"
                ? {
                    modelName: message.metadata?.merged
                      ? "Merged Response"
                      : message.metadata?.modelName || "Unknown model",
                    modelId: message.metadata?.modelId || message.aiModel?.id,
                    merged: message.metadata?.merged || false,
                    mergeType: message.metadata?.mergeType || null,
                    models: message.metadata?.models || null,
                  }
                : null,
            inputTokens: message.inputTokens,
            outputTokens: message.outputTokens,
          }));

          // Get all assistant messages after the most recent user message
          const lastUserMessage =
            userMessages.length > 0
              ? userMessages[userMessages.length - 1]
              : null;

          let assistantMessages = [];
          if (lastUserMessage) {
            assistantMessages = chat.messages.filter(
              (msg) =>
                msg.role === "assistant" &&
                new Date(msg.createdAt) > new Date(lastUserMessage.createdAt)
            );
          }

          // Check if there are any merged responses among assistant messages
          const mergedResponses = assistantMessages.filter(
            (msg) => msg.metadata?.merged === true
          );

          // If there's a merged response, only include that in the responses
          // If mergeType is "original", it means mergeResponse=true was set by default
          const originalMergeExists = mergedResponses.some(
            (msg) => msg.metadata?.mergeType === "original"
          );

          // Determine which responses to show
          let responsesToShow = assistantMessages;
          if (originalMergeExists) {
            // For case 1: only show the merged response when mergeResponse was true by default
            responsesToShow = mergedResponses.filter(
              (msg) => msg.metadata?.mergeType === "original"
            );
          }

          // Format the responses according to which ones we want to show
          const responses = responsesToShow.map((msg) => ({
            name: msg.metadata?.merged
              ? "Merged Response"
              : msg.metadata?.modelName || "Unknown Model",
            response: msg.content,
            isError: msg.metadata?.error === true,
            modelId: msg.metadata?.modelId || msg.aiModel?.id,
            mergeType: msg.metadata?.mergeType || null,
          }));

          return {
            id: chat.id,
            createdAt: chat.createdAt,
            updatedAt: chat.updatedAt,
            messages: formattedMessages,
            // Include content from the last user message for convenience
            content:
              userMessages.length > 0
                ? userMessages[userMessages.length - 1].content
                : null,
            // Match getResponse format for responses
            responses: responses,
            aiModel: chat.aiModel
              ? {
                  id: chat.aiModel.id,
                  name: chat.aiModel.name,
                  model: chat.aiModel.model,
                }
              : null,
          };
        });

        return {
          id: conversation.id,
          title: conversation.title,
          createdAt: conversation.createdAt,
          updatedAt: conversation.updatedAt,
          chats: formattedChats,
          // Include the latest chat details directly for easy access
          latestChat: formattedChats.length > 0 ? formattedChats[0] : null,
        };
      });

      return res.status(200).json({
        status: true,
        message: "Conversations retrieved successfully",
        data: formattedConversations,
      });
    } catch (error) {
      logger.error("Error getting user conversations:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve conversations: " + error.message,
        data: null,
      });
    }
  }
  /**
   * Get a specific conversation with complete chat and message data
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response with detailed conversation data
   */

  async getConversationById(req, res) {
    try {
      const { conversationId } = req.params;
      // The chat page shows the whole conversation, so return every exchange
      // by default (the old default of 10 hid all newer messages). A cap
      // still protects the server from huge responses.
      const { limit = 1000, offset = 0, includeFull = "true" } = req.query;

      // Parse includeFull parameter
      const showFullData = includeFull === "true";

      // Validate conversationId
      if (!conversationId || isNaN(parseInt(conversationId))) {
        return res.status(400).json({
          status: false,
          message: "Invalid conversation ID",
          data: null,
        });
      }

      // Get the conversation with full data if requested
      const conversation = await prisma.conversation.findUnique({
        where: {
          id: parseInt(conversationId),
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              totalTokens: true, // Include current token balance
            },
          },
          chats: {
            orderBy: {
              updatedAt: "asc",
            },
            take: Math.min(Math.max(parseInt(limit) || 1000, 1), 1000),
            skip: Math.max(parseInt(offset) || 0, 0),
            include: {
              aiModel: {
                select: {
                  id: true,
                  name: true,
                  model: true,
                },
              },
              // Include all messages if full data is requested
              messages: showFullData
                ? {
                    orderBy: {
                      createdAt: "asc", // Order by creation time ascending for natural flow
                    },
                    select: {
                      id: true,
                      role: true,
                      content: true,
                      createdAt: true,
                      inputTokens: true,
                      outputTokens: true,
                      metadata: true,
                      attachments: true, // Add this line
                    },
                  }
                : {
                    // Otherwise just include the first message for preview
                    orderBy: {
                      createdAt: "desc",
                    },
                    take: 1,
                    where: {
                      role: "user",
                    },
                  },
              // Include model usage records for token tracking
              usageRecords: showFullData ? true : false,
              // Include count regardless
              _count: {
                select: {
                  messages: true,
                },
              },
            },
          },
        },
      });

      if (!conversation) {
        return res.status(404).json({
          status: false,
          message: "Conversation not found",
          data: null,
        });
      }

      let editedMessage = null;
      let lastChatCreatedAfterEdit = null;

      const allConversationChats = await prisma.chat.findMany({
        where: {
          conversationId: parseInt(conversationId),
        },
        orderBy: {
          createdAt: "asc",
        },
        include: {
          messages: {
            where: {
              metadata: {
                path: ["edited"],
                equals: true,
              },
            },
            orderBy: {
              createdAt: "desc",
            },
            take: 1,
          },
        },
      });

      for (const chat of allConversationChats) {
        if (chat.messages.length > 0) {
          const message = chat.messages[0];
          if (
            !editedMessage ||
            new Date(message.createdAt) > new Date(editedMessage.createdAt)
          ) {
            editedMessage = message;
          }
        }
      }

      if (editedMessage) {
        const editTimestamp = new Date(editedMessage.createdAt);

        for (const chat of allConversationChats) {
          const chatCreatedAt = new Date(chat.createdAt);
          if (chatCreatedAt > editTimestamp) {
            if (
              !lastChatCreatedAfterEdit ||
              chatCreatedAt < new Date(lastChatCreatedAfterEdit.createdAt)
            ) {
              lastChatCreatedAfterEdit = chat;
            }
          }
        }
      }

      let formattedChats = conversation.chats.map((chat) => {
        if (showFullData) {
          // An edit removes everything after the edited prompt (see
          // aiController), so every stored message is current.
          const filteredMessages = chat.messages;

          // Group messages by role for easier access
          const userMessages = filteredMessages.filter(
            (msg) => msg.role === "user"
          );
          const assistantMessages = filteredMessages.filter(
            (msg) => msg.role === "assistant"
          );

          // Format messages with metadata and token info
          const formattedMessages = filteredMessages.map((message) => ({
            id: message.id,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt,
            edited: message.metadata?.edited || false,
            isEdited: message.metadata?.edited === true,
            isStopped: message.metadata?.stopped === true,
            modelInfo:
              message.role === "assistant"
                ? {
                    modelName: message.metadata?.merged
                      ? "Merged Response"
                      : message.metadata?.modelName || "Unknown model",
                    modelId: message.metadata?.modelId,
                    merged: message.metadata?.merged || false,
                    models: message.metadata?.models || null,
                  }
                : null,
            thinkingResults: message.metadata?.thinkingResults || null,
            thinkEnabled: message.metadata?.thinkEnabled || false,
            thinkingModel: message.metadata?.thinkingModel || null,
            inputTokens: message.inputTokens,
            outputTokens: message.outputTokens,
            attachments: message.attachments || null,
          }));

          const responses = assistantMessages.map((msg) => ({
            name: msg.metadata?.merged
              ? "Merged Response"
              : msg.metadata?.modelName || "Unknown Model",
            response: msg.content,
            isError: msg.metadata?.error === true,
            modelId: msg.metadata?.modelId,
            thinkingResults: msg.metadata?.thinkingResults || null,
            thinkEnabled: msg.metadata?.thinkEnabled || false,
            thinkingModel: msg.metadata?.thinkingModel || null,
          }));

          const totalTokensUsed =
            chat.usageRecords?.reduce(
              (sum, record) => sum + record.tokensCharged,
              0
            ) || 0;

          return {
            id: chat.id,
            createdAt: chat.createdAt,
            updatedAt: chat.updatedAt,

            messages: formattedMessages,

            content:
              userMessages.length > 0
                ? userMessages[userMessages.length - 1].content
                : null,

            responses: responses.length > 0 ? responses : undefined,
            tokensUsed: totalTokensUsed,
            aiModel: chat.aiModel
              ? {
                  id: chat.aiModel.id,
                  name: chat.aiModel.name,
                  model: chat.aiModel.model,
                }
              : null,
          };
        } else {
          const lastMessage = chat.messages[0];

          return {
            id: chat.id,
            createdAt: chat.createdAt,
            updatedAt: chat.updatedAt,
            messageCount: chat._count.messages,
            previewMessage:
              lastMessage?.content?.substring(0, 100) || "No messages",
            aiModel: chat.aiModel
              ? {
                  id: chat.aiModel.id,
                  name: chat.aiModel.name,
                  model: chat.aiModel.model,
                }
              : null,
          };
        }
      });

      formattedChats = formattedChats.filter((chat) => {
        if (showFullData) {
          return (chat.messages && chat.messages.length > 0) || chat.content;
        } else {
          return chat.messageCount > 0;
        }
      });

      const totalChats = await prisma.chat.count({
        where: {
          conversationId: parseInt(conversationId),
          messages: {
            some: {},
          },
        },
      });

      const response = {
        id: conversation.id,
        title: conversation.title,
        user: conversation.user,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
        chats: formattedChats,
        editStatus: editedMessage
          ? {
              hasEdits: true,
              lastEditedAt: editedMessage.createdAt,
              newFlowStartedAt: lastChatCreatedAfterEdit
                ? lastChatCreatedAfterEdit.createdAt
                : null,
            }
          : {
              hasEdits: false,
            },
        pagination: {
          total: totalChats,
          limit: parseInt(limit),
          offset: parseInt(offset),
        },
      };

      return res.status(200).json({
        status: true,
        message: "Conversation retrieved successfully",
        data: response,
      });
    } catch (error) {
      logger.error("Error getting conversation by ID:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to retrieve conversation: " + error.message,
        data: null,
      });
    }
  }

  /**
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response with new conversation details
   */
  async createConversation(req, res) {
    try {
      const { userId, title } = req.body;

      // Validate required fields
      if (!userId || !title) {
        return res.status(400).json({
          status: false,
          message: "User ID and title are required",
          data: null,
        });
      }

      // Create new conversation
      const newConversation = await prisma.conversation.create({
        data: {
          userId: parseInt(userId),
          title,
        },
      });

      return res.status(201).json({
        status: true,
        message: "Conversation created successfully",
        data: newConversation,
      });
    } catch (error) {
      logger.error("Error creating conversation:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to create conversation: " + error.message,
        data: null,
      });
    }
  }

  /**
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response with updated conversation details
   */
  async updateConversation(req, res) {
    try {
      const { conversationId } = req.params;
      const { title } = req.body;

      // Validate conversationId
      if (!conversationId || isNaN(parseInt(conversationId))) {
        return res.status(400).json({
          status: false,
          message: "Invalid conversation ID",
          data: null,
        });
      }

      // Validate required fields
      if (!title) {
        return res.status(400).json({
          status: false,
          message: "Title is required",
          data: null,
        });
      }

      // Update conversation
      const updatedConversation = await prisma.conversation.update({
        where: {
          id: parseInt(conversationId),
        },
        data: {
          title,
          updatedAt: new Date(),
        },
      });

      return res.status(200).json({
        status: true,
        message: "Conversation updated successfully",
        data: updatedConversation,
      });
    } catch (error) {
      logger.error("Error updating conversation:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to update conversation: " + error.message,
        data: null,
      });
    }
  }

  /**
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @returns {Object} JSON response confirming deletion
   */
  async deleteConversation(req, res) {
    try {
      const { conversationId } = req.params;

      // Validate conversationId
      if (!conversationId || isNaN(parseInt(conversationId))) {
        return res.status(400).json({
          status: false,
          message: "Invalid conversation ID",
          data: null,
        });
      }

      // Delete conversation (chats and messages will cascade delete per schema)
      await prisma.conversation.delete({
        where: {
          id: parseInt(conversationId),
        },
      });

      return res.status(200).json({
        status: true,
        message: "Conversation deleted successfully",
        data: null,
      });
    } catch (error) {
      logger.error("Error deleting conversation:", error);
      return res.status(500).json({
        status: false,
        message: "Failed to delete conversation: " + error.message,
        data: null,
      });
    }
  }
}

export default new ConversationController();
