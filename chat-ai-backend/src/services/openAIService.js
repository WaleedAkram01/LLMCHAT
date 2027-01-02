import { createOpenAIClient } from "../utils/client.js";
import logger from "../utils/logger.js";
import { MAX_OUTPUT_TOKENS } from "./usageLimits.js";

// Normalises token usage across OpenAI chat, OpenAI responses and Gemini APIs
const readUsage = (usage) => {
  if (!usage) return null;
  const input = usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount;
  const output =
    usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount;
  if (input == null && output == null) return null;
  return { inputTokens: input || 0, outputTokens: output || 0 };
};

// ~4 characters per token; used only when a provider reports no usage
const estimateTokens = (value) =>
  Math.ceil((typeof value === "string" ? value : JSON.stringify(value ?? "")).length / 4);

// Writes the call's token usage into the caller-supplied object (if any)
const fillUsage = (usageOut, providerUsage, input, output) => {
  if (!usageOut) return;
  Object.assign(
    usageOut,
    providerUsage ?? {
      inputTokens: estimateTokens(input),
      outputTokens: estimateTokens(output),
      estimated: true,
    }
  );
};

// Some reasoning models (e.g. mistral-large-latest) return content as a list
// of parts: [{type:"thinking", thinking:[...]}, {type:"text", text:"..."}].
// The answer is the text parts; the thinking parts are used only if there is
// no text at all.
const contentText = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : String(content);
  const flatten = (parts) =>
    parts.map((part) => (typeof part === "string" ? part : part?.text ?? "")).join("");
  const text = flatten(content.filter((part) => typeof part === "string" || part?.type === "text"));
  if (text.trim()) return text;
  return content
    .filter((part) => part?.type === "thinking")
    .map((part) => (Array.isArray(part.thinking) ? flatten(part.thinking) : String(part.thinking ?? "")))
    .join("\n");
};

// True when generateOutput can do a real web search for this provider/model
// (Perplexity, Grok, Gemini, OpenAI, and Groq's gpt-oss models). Other
// models only answer from what they already know.
export const supportsWebSearch = (url, model) => {
  const u = String(url || "");
  if (!u || u.includes("openai.com")) return true;
  if (u.includes("perplexity.ai") || u.includes("x.ai")) return true;
  if (u.includes("generativelanguage.googleapis.com")) return true;
  return u.includes("groq.com") && String(model).startsWith("openai/gpt-oss");
};

class OpenAIService {

  async generateOutput(
    content,
    model,
    apiKey,
    url = null,
    conversationHistory = [],
    modelName = null,
    isWebSearch = false,
    processedFiles = [],
    conversationId = null,
    usageOut = null
  ) {
    const clientInstance = createOpenAIClient(apiKey, url);
    // const modelKey = modelName || model;
    const modelKey = `${conversationId || "default"}_${modelName || model}`;
    const isPerplexity = url && url.includes("perplexity.ai");
    const isGrok = url && url.includes("x.ai");
    const isDeepseek = url && url.includes("deepseek.com");
    const isGemini = url && url.includes("generativelanguage.googleapis.com");
    const isChatGPT =
      !url || url.includes("openai.com") || url.includes("api.openai.com");
    let responseContent;
    let providerUsage = null;
    const isDeepseekReasoner = isDeepseek && model === "deepseek-reasoner";

    try {
      // History comes only from this request's conversation (loaded from the
      // DB per user). A copy is used so parallel model calls don't share it.
      let modelHistory = [...conversationHistory];

      const latestUserMessage = modelHistory
        .filter((msg) => msg.role === "user")
        .pop();

      // Create message content with files if they exist
      let messageContent = content;
      logger.debug(processedFiles);
      if (processedFiles && processedFiles.length > 0) {
        logger.debug("=== DETAILED PROCESSEDFILES DEBUG ===");
        processedFiles.forEach((file, index) => {
          logger.debug(`File ${index}:`, {
            type: typeof file,
            isString: typeof file === "string",
            length: file.length || "no length",
            preview:
              typeof file === "string"
                ? file.substring(0, 100)
                : "not a string",
            allKeys: Object.keys(file),
          });
        });
        logger.debug("=== END DEBUG ===");

        const hasImages = processedFiles.some(
          (file) =>
            file.type === "image_url" ||
            (typeof file === "object" && file.image_url)
        );

        if (hasImages) {
          // Use multi-modal array format for images + text
          messageContent = [{ type: "text", text: content }];

          processedFiles.forEach((file, index) => {
            logger.debug(`Processing file ${index} for multi-modal:`, {
              type: typeof file,
              fileType: file.type,
            });

            if (typeof file === "string") {
              // Handle extracted text content (like from PDFs)
              messageContent.push({
                type: "text",
                text: `\n\n--- Content from uploaded file ---\n${file}`,
              });
            } else if (file.type === "image_url") {
              // Handle images
              messageContent.push({
                type: "image_url",
                image_url: file.image_url,
              });
            } else if (file.type === "text" && file.textContent) {
              // Handle text files
              messageContent.push({
                type: "text",
                text: `\n\n--- Content from ${
                  file.filename || "uploaded file"
                } ---\n${file.textContent}`,
              });
            } else if (file.textContent) {
              // Handle other files with extracted text content
              messageContent.push({
                type: "text",
                text: `\n\n--- Extracted content from ${
                  file.filename || "uploaded file"
                } ---\n${file.textContent}`,
              });
            } else {
              // Handle other file types
              messageContent.push({
                type: "text",
                text: `\n\n[File: ${file.filename || "uploaded file"} (${
                  file.mimeType || "unknown type"
                }) - content processed separately]`,
              });
            }
          });
        } else {
          // Use simple string format when no images (more compatible with text-only models)
          let extractedTexts = [];

          processedFiles.forEach((file, index) => {
            logger.debug(`Processing file ${index} for text-only:`, {
              type: typeof file,
              isString: typeof file === "string",
              length: file.length || "no length",
            });

            if (typeof file === "string") {
              // Handle extracted text content (like from PDFs)
              extractedTexts.push(
                `\n\n--- Content from uploaded file ---\n${file}`
              );
            } else if (file.type === "text" && file.textContent) {
              extractedTexts.push(
                `\n\n--- Content from ${
                  file.filename || "uploaded file"
                } ---\n${file.textContent}`
              );
            } else if (file.textContent) {
              extractedTexts.push(
                `\n\n--- Extracted content from ${
                  file.filename || "uploaded file"
                } ---\n${file.textContent}`
              );
            } else {
              extractedTexts.push(
                `\n\n[File: ${file.filename || "uploaded file"} (${
                  file.mimeType || "unknown type"
                }) - content processed separately]`
              );
            }
          });

          // Combine user's original message with extracted file content
          messageContent = content + extractedTexts.join("");
        }

        logger.debug("----------------Final messageContent-------------- ");
        logger.debug(messageContent);
        logger.debug("----------------End messageContent-------------- ");
      }

      if (
        !latestUserMessage ||
        JSON.stringify(latestUserMessage.content) !==
          JSON.stringify(messageContent)
      ) {
        modelHistory.push({
          role: "user",
          content: messageContent,
        });
      }

      // Format the history for API request
      let formattedHistory;
      if (isWebSearch) {
        let webSearchContent = content;
        if (processedFiles && processedFiles.length > 0) {
          webSearchContent = [{ type: "text", text: content }];

          processedFiles.forEach((file) => {
            if (file.type === "image_url") {
              webSearchContent.push({
                type: "image_url",
                image_url: file.image_url,
              });
            } else {
              webSearchContent.push({
                type: "text",
                text: `[File: ${file.filename} (${file.mimeType})]`,
              });
            }
          });
        }

        formattedHistory = [
          {
            role: "user",
            content: webSearchContent,
          },
        ];
      } else if (isPerplexity) {
        // Ensure properly alternating messages for Perplexity
        formattedHistory = this.ensureAlternatingMessages(modelHistory);
        logger.debug(
          `Model ${modelKey} history has ${formattedHistory.length} messages (Perplexity format)`
        );
      } else {
        // For other models, use the full history
        formattedHistory = modelHistory.map((msg) => ({
          role: msg.role,
          content: msg.content,
        }));
        logger.debug(
          `Model ${modelKey} history has ${formattedHistory.length} messages`
        );
      }

      // Create the system message - different for web search
      const systemMessage = {
        role: "system",
        content: isWebSearch
          ? "You are a helpful assistant with access to real-time web information. Provide accurate, up-to-date responses based on current web data. When citing sources, include relevant exact links when available. Format your response in markdown for better readability."
          : "Generate response according to prompt. If response contains points or lists, return the response in markdown.",
      };

      // Construct the final messages array based on the API
      let messages;
      if (isPerplexity) {
        // For Perplexity, system message must be first, then alternating user/assistant
        messages = [systemMessage, ...formattedHistory];
      } else {
        // For other APIs, append system message at the end
        messages = [...formattedHistory, systemMessage];
      }

      // Special handling for Deepseek Reasoner
      if (isDeepseekReasoner) {
        // Make sure the last message is from user
        const lastMessage = messages[messages.length - 1];
        if (lastMessage.role !== "user") {
          // Find the last user message and move it to the end
          const lastUserMessageIndex = messages
            .map((msg, index) => ({ role: msg.role, index }))
            .filter((item) => item.role === "user")
            .pop();

          if (lastUserMessageIndex) {
            const userMessage = messages[lastUserMessageIndex.index];
            // Remove it from current position
            messages.splice(lastUserMessageIndex.index, 1);
            // Add it to the end
            messages.push(userMessage);
          } else {
            // If no user message found, create a dummy one
            messages.push({
              role: "user",
              content: content || "Please respond to this request.",
            });
          }
        }
      }

      // Configure API call parameters - enhanced for web search
      const apiParams = {
        model,
        messages: messages,
      };
      // Every answer has a length limit, so one call can't cost without end.
      // OpenAI's newer models accept only max_completion_tokens.
      if (isChatGPT) apiParams.max_completion_tokens = MAX_OUTPUT_TOKENS;
      else apiParams.max_tokens = MAX_OUTPUT_TOKENS;

      // Handle web search parameters for different models
      if (isWebSearch) {
        if (isChatGPT) {
          // For OpenAI/ChatGPT, use the new responses API for web search
          try {
            logger.debug("Using OpenAI responses API for web search");

            // Prepare the input text from the last user message
            let inputText = content;
            if (Array.isArray(content)) {
              // Extract text from multimodal content
              inputText = content
                .filter((item) => item.type === "text")
                .map((item) => item.text)
                .join(" ");
            }

            // Use the responses API instead of chat completions for web search
            const webSearchResponse = await clientInstance.responses.create({
              model: model,
              tools: [{ type: "web_search_preview" }],
              tool_choice: { type: "web_search_preview" },
              input: inputText,
              max_output_tokens: MAX_OUTPUT_TOKENS,
            });
            providerUsage = readUsage(webSearchResponse.usage);

            const messageOutput = webSearchResponse.output.find(
              (item) => item.type === "message"
            );
            if (
              messageOutput &&
              messageOutput.content &&
              messageOutput.content[0]
            ) {
              responseContent = messageOutput.content[0].text || "";

              // Extract citations from annotations
              const annotations = messageOutput.content[0].annotations || [];
              const citations = annotations.filter(
                (ann) => ann.type === "url_citation"
              );

              // Add sources section if citations exist
              if (
                citations.length > 0 &&
                !responseContent.includes("Sources:") &&
                !responseContent.includes("## Sources")
              ) {
                responseContent += "\n\n## Sources\n";
                citations.forEach((citation, index) => {
                  responseContent += `[${index + 1}] ${citation.title}: ${
                    citation.url
                  }\n`;
                });
              }
            } else {
              responseContent = webSearchResponse.output_text || "";
            }

            // Add sources section if not present
            if (
              !responseContent.includes("Sources:") &&
              !responseContent.includes("## Sources")
            ) {
              responseContent +=
                "\n\n*Note: This response includes web search results.*";
            }
          } catch (webSearchError) {
            logger.error("Error with OpenAI web search:", webSearchError);
            // Fall back to regular chat completion
            logger.debug("Falling back to regular chat completion for OpenAI");

            // Update system message for fallback
            systemMessage.content =
              "You are a helpful assistant. Note: Web search is not available, providing response based on training data.";
            messages = [...formattedHistory, systemMessage];

            const fallbackCompletion =
              await clientInstance.chat.completions.create({
                model: model,
                messages: messages,
                max_completion_tokens: MAX_OUTPUT_TOKENS,
              });
            responseContent =
              contentText(fallbackCompletion.choices[0]?.message?.content);
            providerUsage = readUsage(fallbackCompletion.usage);
          }
        } else if (isPerplexity) {
          apiParams.temperature = 0.1; // Lower temperature for more factual responses
          apiParams.max_tokens = 4000;
        } else if (isGrok) {
          apiParams.search_parameters = {
            mode: "auto",
          };
        }

        // Updated direct API call section for Gemini
        // else if (isGemini && isWebSearch) {
        //   try {
        //     logger.debug("Using direct Google API call for Gemini web search");

        //     // Create a direct fetch to Google API instead of using OpenAI compatibility layer
        //     const headers = {
        //       "Content-Type": "application/json",
        //       "x-goog-api-key": apiKey,
        //     };

        //     // Format messages for Gemini API
        //     const formattedMessages = messages.map((msg) => ({
        //       role: msg.role === "system" ? "user" : msg.role, // Gemini doesn't support system role directly
        //       parts: [{ text: msg.content }],
        //     }));

        //     // Create the request body with the correct google_search parameter
        //     const requestBody = {
        //       contents: formattedMessages,
        //       generation_config: {
        //         temperature: 0.1,
        //         maxOutputTokens: 4000,
        //         topP: 0.8,
        //         topK: 40,
        //       },
        //       tools: [
        //         {
        //           // Use google_search instead of googleSearchRetrieval as per the error message
        //           google_search: {},
        //         },
        //       ],
        //     };

        //     const endpoint =
        //       url.replace("/openai/", "/models/") + model + ":generateContent";
        //     logger.debug(`Using direct Gemini endpoint: ${endpoint}`);
        //     logger.debug("Request body:", JSON.stringify(requestBody, null, 2));

        //     const response = await fetch(endpoint, {
        //       method: "POST",
        //       headers: headers,
        //       body: JSON.stringify(requestBody),
        //     });

        //     if (!response.ok) {
        //       const errorText = await response.text();
        //       logger.error(
        //         `Error from Gemini API: ${response.status} - ${errorText}`
        //       );
        //       throw new Error(`Direct Gemini API error: ${response.status}`);
        //     }

        //     const data = await response.json();
        //     logger.debug("Received direct Gemini response:", data);

        //     // Extract the content from Gemini's response format
        //     if (
        //       data.candidates &&
        //       data.candidates.length > 0 &&
        //       data.candidates[0].content &&
        //       data.candidates[0].content.parts &&
        //       data.candidates[0].content.parts.length > 0
        //     ) {
        //       // Process the response to include source attribution if available
        //       let responseText = data.candidates[0].content.parts[0].text;

        //       // Check for and format citations if they exist
        //       if (
        //         data.candidates[0].citationMetadata &&
        //         data.candidates[0].citationMetadata.citations &&
        //         data.candidates[0].citationMetadata.citations.length > 0
        //       ) {
        //         // Add a Sources section if not already present
        //         if (
        //           !responseText.includes("Sources:") &&
        //           !responseText.includes("## Sources")
        //         ) {
        //           responseText += "\n\n## Sources\n";

        //           data.candidates[0].citationMetadata.citations.forEach(
        //             (citation, index) => {
        //               if (citation.uri) {
        //                 responseText += `[${index + 1}] ${
        //                   citation.title || "Source"
        //                 }: ${citation.uri}\n`;
        //               }
        //             }
        //           );
        //         }
        //       }

        //       return responseText;
        //     } else {
        //       throw new Error("Invalid response structure from Gemini API");
        //     }
        //   } catch (directApiError) {
        //     logger.error("Error with direct Gemini API call:", directApiError);
        //     // Fall back to compatibility approach with modified parameters
        //     logger.debug("Falling back to compatibility layer approach");

        //     // Modify the system message to include web search instruction
        //     systemMessage.content =
        //       "You have access to Google Search. USE GOOGLE SEARCH to provide up-to-date information. Always include numbered citations [1], [2], etc. in your answer and list all sources with their URLs at the end.";

        //     messages = [...formattedHistory, systemMessage];
        //     apiParams.messages = messages;

        //     // Remove tools parameter which might be causing issues in compatibility mode
        //     delete apiParams.tools;

        //     // Add specific parameter that works with the compatibility layer
        //     apiParams.google_search = true; // Try this parameter for compatibility layer
        //   }
        // }

        // Updated Gemini web search section - replace the existing else if (isGemini && isWebSearch) block
        else if (isGemini && isWebSearch) {
          try {
            logger.debug("Using direct Google API call for Gemini web search");

            // Create a direct fetch to Google API
            const headers = {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            };

            // Format messages for Gemini API - convert system message to user message
            const formattedContents = [];

            messages.forEach((msg) => {
              if (msg.role === "system") {
                // Add system message as a user message
                formattedContents.push({
                  role: "user",
                  parts: [{ text: msg.content }],
                });
              } else if (msg.role === "user") {
                // Handle multimodal content properly
                let parts = [];
                if (Array.isArray(msg.content)) {
                  msg.content.forEach((item) => {
                    if (item.type === "text") {
                      parts.push({ text: item.text });
                    } else if (item.type === "image_url") {
                      parts.push({
                        text: `[Image content: ${item.image_url.url}]`,
                      });
                    }
                  });
                } else {
                  parts = [{ text: msg.content }];
                }

                formattedContents.push({
                  role: "user",
                  parts: parts,
                });
              } else if (msg.role === "assistant") {
                formattedContents.push({
                  role: "model", // Gemini uses "model" instead of "assistant"
                  parts: [{ text: msg.content }],
                });
              }
            });

            // Create the request body with correct google_search tool
            const requestBody = {
              contents: formattedContents,
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 4000,
                topP: 0.8,
                topK: 40,
              },
              tools: [
                {
                  googleSearch: {}, // Correct parameter name
                },
              ],
            };

            // Construct the correct endpoint
            const baseUrl = url.replace("/openai/", "/");
            const endpoint = `${baseUrl}models/${model}:generateContent`;
            logger.debug(`Using direct Gemini endpoint: ${endpoint}`);

            const response = await fetch(endpoint, {
              method: "POST",
              headers: headers,
              body: JSON.stringify(requestBody),
            });

            if (!response.ok) {
              const errorText = await response.text();
              logger.error(
                `Error from Gemini API: ${response.status} - ${errorText}`
              );
              throw new Error(`Direct Gemini API error: ${response.status}`);
            }

            const data = await response.json();
            logger.debug("Received direct Gemini response:", data);

            // Extract the content from Gemini's response format
            if (
              data.candidates &&
              data.candidates.length > 0 &&
              data.candidates[0].content &&
              data.candidates[0].content.parts &&
              data.candidates[0].content.parts.length > 0
            ) {
              // Get the main response text
              let responseText = data.candidates[0].content.parts
                .map((part) => part.text)
                .join("");

              // Extract sources from grounding metadata
              const sources = [];

              // Check for grounding support and extract web sources
              if (
                data.candidates[0].groundingSupport &&
                data.candidates[0].groundingSupport.length > 0
              ) {
                data.candidates[0].groundingSupport.forEach((support) => {
                  if (support.segment && support.groundingChunkIndices) {
                    support.groundingChunkIndices.forEach((chunkIndex) => {
                      if (
                        data.candidates[0].groundingMetadata &&
                        data.candidates[0].groundingMetadata.groundingChunks &&
                        data.candidates[0].groundingMetadata.groundingChunks[
                          chunkIndex
                        ]
                      ) {
                        const chunk =
                          data.candidates[0].groundingMetadata.groundingChunks[
                            chunkIndex
                          ];
                        if (chunk.web && chunk.web.uri && chunk.web.title) {
                          sources.push({
                            title: chunk.web.title,
                            url: chunk.web.uri,
                          });
                        }
                      }
                    });
                  }
                });
              }

              // Alternative: Check for retrievedContext if groundingSupport is not available
              if (
                sources.length === 0 &&
                data.candidates[0].groundingMetadata
              ) {
                const metadata = data.candidates[0].groundingMetadata;

                // Check for retrievedContext
                if (
                  metadata.retrievedContext &&
                  metadata.retrievedContext.length > 0
                ) {
                  metadata.retrievedContext.forEach((context) => {
                    if (context.uri && context.title) {
                      sources.push({
                        title: context.title,
                        url: context.uri,
                      });
                    }
                  });
                }

                // Check for webSearchQueries and searchEntryPoint
                if (metadata.searchEntryPoint && metadata.webSearchQueries) {
                  // Try to extract sources from searchEntryPoint if available
                  if (metadata.searchEntryPoint.renderedContent) {
                    // Parse rendered content for URLs (this is a fallback approach)
                    const urlRegex = /https?:\/\/[^\s)]+/g;
                    const urls =
                      metadata.searchEntryPoint.renderedContent.match(
                        urlRegex
                      ) || [];
                    urls.forEach((url, index) => {
                      sources.push({
                        title: `Search Result ${index + 1}`,
                        url: url.replace(/[).,;]$/, ""), // Remove trailing punctuation
                      });
                    });
                  }
                }
              }

              // Remove duplicate sources
              const uniqueSources = sources.filter(
                (source, index, self) =>
                  index === self.findIndex((s) => s.url === source.url)
              );

              // Add sources section if sources were found
              if (uniqueSources.length > 0) {
                responseText += "\n\n## Sources\n";
                uniqueSources.forEach((source, index) => {
                  responseText += `[${index + 1}] ${source.title}: ${
                    source.url
                  }\n`;
                });
              } else {
                // Fallback message if no sources were extracted
                responseText +=
                  "\n\n*Response generated using web search results.*";
              }

              fillUsage(usageOut, readUsage(data.usageMetadata), messages, responseText);
              return responseText;
            } else {
              throw new Error("Invalid response structure from Gemini API");
            }
          } catch (directApiError) {
            logger.error("Error with direct Gemini API call:", directApiError);
            // Fall back to compatibility approach
            logger.debug("Falling back to compatibility layer approach");

            // Modify the system message to include web search instruction
            systemMessage.content =
              "You have access to Google Search. Use web search to provide up-to-date information. Always include numbered citations [1], [2], etc. in your response and list all sources with their URLs at the end in a 'Sources:' section.";

            messages = [...formattedHistory, systemMessage];
            apiParams.messages = messages;
          }
        }
        // Update system message for web search (regardless of model)
        if (!isChatGPT) {
          systemMessage.content =
            "You are a helpful assistant with access to real-time web information. Provide accurate, up-to-date responses based on current web data. ALWAYS include sources for your information by adding numbered citations ([1], [2], etc.) throughout your response and list all sources with their URLs at the end in a 'Sources:' section. Format your response in markdown for better readability.";
        }
      }

      // Groq's gpt-oss models have a built-in browser_search tool. Without it
      // they still try to call a tool in web search mode, and Groq rejects that.
      const isGroqBrowserModel =
        url && url.includes("groq.com") && String(model).startsWith("openai/gpt-oss");
      if (isWebSearch && isGroqBrowserModel) {
        apiParams.tools = [{ type: "browser_search" }];
        apiParams.tool_choice = "auto";
      }

      // If we're still using the OpenAI client (not direct API call)
      // let responseContent;
      if (typeof responseContent === "undefined") {
        const completion = await clientInstance.chat.completions.create(
          apiParams
        );
        responseContent = contentText(completion.choices[0]?.message?.content);
        providerUsage = readUsage(completion.usage);
        if (isGroqBrowserModel) {
          // Remove the tool's internal citation markers, e.g. 【1†L4-L7】
          responseContent = responseContent.replace(/【[^】]*】/g, "");
        }
      }

      if (!responseContent && !isPerplexity) {
        logger.error(`Empty response from ${modelKey}`);
        throw new Error(`Empty response received from ${modelKey}`);
      }

      fillUsage(usageOut, providerUsage, messages, responseContent);
      return responseContent;
    } catch (error) {
      logger.error(`Error generating output with ${modelKey}:`, error);
      throw error;
    }
  }

  async generateThinking(content, thinkingModel, usageOut = null) {
    try {
      const isDeepseekReasoner =
        thinkingModel.url &&
        thinkingModel.url.includes("deepseek.com") &&
        thinkingModel.model === "deepseek-reasoner";

      const thinkingPrompt = `
You are in THINKING MODE. This is your space to thoroughly analyze a problem before formulating a response.

INPUT QUERY: ${content}

Take a deep breath and work through this step-by-step. Your thinking should be comprehensive and explore multiple angles.

First, understand the query:
- What is being asked? Restate the core question/request in your own words.
- What implicit assumptions might be embedded in this request?
- What are the key terms that need precise definition?

Second, activate relevant knowledge:
- What domains of knowledge are most relevant to this query?
- What frameworks, models, or principles apply here?
- What similar problems have you encountered before, and what can be learned from them?

Third, explore possible approaches:
- What are at least 3 different ways to address this question?
- For each approach, what are the strengths and limitations?
- Which approach seems most promising and why?

Fourth, identify potential challenges:
- What information might be missing that would help address this better?
- Where might errors in reasoning occur when answering this?
- What counterarguments or alternative perspectives should be considered?

Fifth, formulate a structured response plan:
- What key points must be included in a comprehensive response?
- What common misconceptions might need to be addressed?
- What examples or evidence would strengthen the response?

Give a focused analysis for each section above. Keep the whole analysis under 250 words: short bullet points, no filler. For a simple question, a few lines are enough.`;

      // For Deepseek Reasoner, we need special handling
      if (isDeepseekReasoner) {
        logger.debug(
          "Using special configuration for Deepseek Reasoner thinking"
        );

        // For Deepseek Reasoner, we use a simplified approach with just one user message
        const clientInstance = createOpenAIClient(
          thinkingModel.apiKey,
          thinkingModel.url
        );

        // const messages = [
        //   {
        //     role: "system",
        //     content:
        //       "You are a reasoning engine designed to think deeply about complex problems.",
        //   },
        //   {
        //     role: "user",
        //     content: thinkingPrompt,
        //   },
        // ];
        const messages = [
          {
            role: "user",
            content: `You are a reasoning engine designed to think deeply about complex problems.\n\n${thinkingPrompt}`,
          },
        ];
        const completion = await clientInstance.chat.completions.create({
          model: thinkingModel.model,
          messages: messages,
          max_tokens: MAX_OUTPUT_TOKENS,
        });

        const thinking = contentText(completion.choices[0]?.message?.content);
        fillUsage(usageOut, readUsage(completion.usage), messages, thinking);
        return thinking;
      } else {
        // For other models, use the regular generateOutput method
        const thinking = await this.generateOutput(
          thinkingPrompt,
          thinkingModel.model,
          thinkingModel.apiKey,
          thinkingModel.url,
          [],
          `${thinkingModel.name}-Thinking`,
          false,
          [],
          null,
          usageOut
        );

        return thinking;
      }
    } catch (error) {
      logger.error(
        `Error generating thinking with ${thinkingModel.name}:`,
        error
      );
      throw error;
    }
  }
  // Helper method to ensure we have proper alternating messages for Perplexity
  ensureAlternatingMessages(messages) {
    if (messages.length === 0) return [];

    const result = [];
    let expectedRole = "user";
    for (const message of messages) {
      if (message.role === expectedRole) {
        result.push({
          role: message.role,
          content: message.content || "",
        });
        expectedRole = expectedRole === "user" ? "assistant" : "user";
      }
    }

    // If the last message is from an assistant and we need a user message,
    // remove it as we're about to add a new user message
    if (
      result.length > 0 &&
      result[result.length - 1].role === "assistant" &&
      messages[messages.length - 1].role === "user"
    ) {
      result.push({
        role: "user",
        content: messages[messages.length - 1].content || "", // Ensure content is never undefined
      });
    }

    // Ensure we end with a user message for the API to respond to
    if (result.length > 0 && result[result.length - 1].role !== "user") {
      // Find the last user message
      const lastUserMessage = messages
        .filter((msg) => msg.role === "user")
        .pop();
      if (lastUserMessage) {
        result.push({
          role: "user",
          content: lastUserMessage.content || "", // Ensure content is never undefined
        });
      }
    }

    return result;
  }
}

export default new OpenAIService();
