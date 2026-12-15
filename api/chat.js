
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      code: "METHOD_NOT_ALLOWED",
      error: { message: "Method not allowed" }
    });
  }

  const customKey = req.headers["x-groq-api-key"];

  const apiKey = customKey || process.env.GROQ_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      code: "MISSING_API_KEY",
      error: {
        message: "GROQ_API_KEY is not configured on the server."
      }
    });
  }

  const model =
    process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

  const body = req.body || {};

  let messages = body.messages;

  // Support for the old single-message format.
  if (!Array.isArray(messages) && typeof body.message === "string") {
    messages = [
      { role: "user", content: body.message }
    ];
  }

  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({
      code: "INVALID_MESSAGES",
      error: {
        message: "A non-empty messages array is required."
      }
    });
  }

  if (messages.length > 40) {
    return res.status(400).json({
      code: "TOO_MANY_MESSAGES",
      error: {
        message: "Maximum 40 messages are allowed."
      }
    });
  }

  const cleanMessages = [];

  for (const item of messages) {
    if (
      !item ||
      !["user", "assistant"].includes(item.role) ||
      typeof item.content !== "string"
    ) {
      return res.status(400).json({
        code: "INVALID_MESSAGE",
        error: {
          message: "Invalid message format."
        }
      });
    }

    if (item.content.length > 350) {
      return res.status(400).json({
        code: "MESSAGE_TOO_LONG",
        error: {
          message: "Messages cannot exceed 350 characters."
        }
      });
    }

    cleanMessages.push({
      role: item.role,
      content: item.content
    });
  }

  const lastMessage = cleanMessages[cleanMessages.length - 1];

  if (lastMessage.role !== "user") {
    return res.status(400).json({
      code: "INVALID_LAST_MESSAGE",
      error: {
        message: "The last message must be from the user."
      }
    });
  }

  const controller = new AbortController();

  let clientDisconnected = false;

  res.on("close", () => {
    if (!res.writableEnded) {
      clientDisconnected = true;
      controller.abort();
    }
  });

  try {
    const groqResponse = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",

        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },

        signal: controller.signal,

        body: JSON.stringify({
          model,

          messages: [
            {
              role: "system",
              content:
                "You are Bubble AI 3.4, a helpful and intelligent AI assistant. " +
                "Answer in the language used by the user. " +
                "Use Markdown when appropriate. " +
                "Be clear, accurate and helpful."
            },
            ...cleanMessages
          ],

          temperature: 0.7,
          max_tokens: 1024,
          top_p: 1,
          stream: true
        })
      }
    );

    // Handle Groq errors before starting the stream.
    if (!groqResponse.ok) {
      const errorText = await groqResponse.text();

      let errorData = {};

      try {
        errorData = JSON.parse(errorText);
      } catch {
        errorData = {};
      }

      const groqMessage =
        errorData.error?.message ||
        errorData.message ||
        errorText ||
        `Groq returned HTTP ${groqResponse.status}`;

      console.error("Groq API error:", {
        status: groqResponse.status,
        message: groqMessage,
        model
      });

      if (groqResponse.status === 429) {
        return res.status(429).json({
          code: "GROQ_RATE_LIMIT",
          error: {
            message: groqMessage
          }
        });
      }

      if (
        groqResponse.status === 401 ||
        groqResponse.status === 403
      ) {
        return res.status(groqResponse.status).json({
          code: "INVALID_API_KEY",
          error: {
            message: groqMessage
          }
        });
      }

      return res.status(groqResponse.status).json({
        code: "GROQ_API_ERROR",
        error: {
          message: groqMessage
        }
      });
    }

    if (!groqResponse.body) {
      return res.status(502).json({
        code: "EMPTY_GROQ_RESPONSE",
        error: {
          message: "Groq returned an empty response."
        }
      });
    }

    // Start Server-Sent Events streaming.
    res.status(200);

    res.setHeader(
      "Content-Type",
      "text/event-stream; charset=utf-8"
    );

    res.setHeader(
      "Cache-Control",
      "no-cache, no-transform"
    );

    res.setHeader(
      "Connection",
      "keep-alive"
    );

    res.setHeader(
      "X-Accel-Buffering",
      "no"
    );

    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    const reader = groqResponse.body.getReader();

    try {
      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        if (clientDisconnected || res.destroyed) {
          controller.abort();
          break;
        }

        if (value) {
          const chunk = Buffer.from(value);

          if (!res.write(chunk)) {
            await new Promise((resolve, reject) => {
              res.once("drain", resolve);
              res.once("error", reject);
            });
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    if (!res.destroyed && !res.writableEnded) {
      res.end();
    }

  } catch (error) {
    if (
      error.name === "AbortError" ||
      clientDisconnected
    ) {
      return;
    }

    console.error("Bubble backend error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        code: "SERVER_ERROR",
        error: {
          message: error.message || "Internal server error."
        }
      });
    }

    if (!res.destroyed && !res.writableEnded) {
      res.end();
    }
  }
}

