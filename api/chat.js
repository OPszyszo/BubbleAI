
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      code: "METHOD_NOT_ALLOWED",
      error: {
        message: "Method not allowed"
      }
    });
  }

  try {
    // API KEY
    const customKey = req.headers["x-groq-api-key"];
    const apiKey = customKey || process.env.GROQ_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        code: "MISSING_API_KEY",
        error: {
          message: "No Groq API key configured."
        }
      });
    }

    // MODEL
    const model =
      process.env.GROQ_MODEL || "openai/gpt-oss-120b";

    // REQUEST BODY
    const body = req.body || {};

    const messages = Array.isArray(body.messages)
      ? body.messages
      : body.message
        ? [{ role: "user", content: body.message }]
        : [];

    const mode = body.mode === "research"
      ? "research"
      : "chat";

    // VALIDATE MESSAGE COUNT
    if (!messages.length || messages.length > 40) {
      return res.status(400).json({
        code: "INVALID_MESSAGES",
        error: {
          message: "Invalid message history."
        }
      });
    }

    // VALIDATE ROLES AND CONTENT
    for (const message of messages) {
      if (
        !message ||
        !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string"
      ) {
        return res.status(400).json({
          code: "INVALID_MESSAGE",
          error: {
            message: "Invalid message format."
          }
        });
      }
    }

    // ONLY CHECK THE LATEST USER MESSAGE
    const latestUserMessage = [...messages]
      .reverse()
      .find(message => message.role === "user");

    if (!latestUserMessage) {
      return res.status(400).json({
        code: "MISSING_USER_MESSAGE",
        error: {
          message: "A user message is required."
        }
      });
    }

    if (latestUserMessage.content.length > 350) {
      return res.status(400).json({
        code: "MESSAGE_TOO_LONG",
        error: {
          message: "Your message cannot exceed 350 characters."
        }
      });
    }

    // SYSTEM PROMPTS
    const chatSystemPrompt = `
You are Bubble AI 3.5, a helpful and intelligent AI assistant.

Your goals:
- Give accurate, useful and clear answers.
- Be friendly and natural.
- Explain complicated things in an understandable way.
- Use Markdown formatting when useful.
- Use code blocks for programming code.
- Never claim to have performed actions you did not perform.
- If you do not know something, say so honestly.
- Respond in the same language as the user unless asked otherwise.
`;

    const researchSystemPrompt = `
You are Bubble AI 3.5 operating in RESEARCH MODE.

Your task is to provide deeper, more structured and analytical answers.

Instructions:
- Analyze the user's question carefully.
- Give detailed explanations and useful context.
- Separate confirmed facts from assumptions.
- Point out uncertainty when information may be incomplete.
- Organize answers using clear headings and bullet points.
- Compare alternatives when relevant.
- Provide examples where useful.
- Do not invent sources, statistics, facts or citations.
- Do not claim to browse the internet or access live information unless a browsing tool is actually available.
- Respond in the same language as the user unless asked otherwise.
`;

    const systemPrompt = mode === "research"
      ? researchSystemPrompt
      : chatSystemPrompt;

    // GROQ REQUEST
    const groqResponse = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content: systemPrompt
            },
            ...messages
          ],
          stream: true,
          temperature: 0.7
        })
      }
    );

    // GROQ ERRORS
    if (!groqResponse.ok) {
      const errorText = await groqResponse.text();

      console.error(
        "Groq API error:",
        groqResponse.status,
        errorText
      );

      if (groqResponse.status === 429) {
        return res.status(429).json({
          code: "GROQ_RATE_LIMIT",
          error: {
            message: "Groq rate limit reached."
          }
        });
      }

      if (
        groqResponse.status === 401 ||
        groqResponse.status === 403
      ) {
        return res.status(401).json({
          code: "INVALID_API_KEY",
          error: {
            message: "Invalid Groq API key."
          }
        });
      }

      return res.status(502).json({
        code: "GROQ_API_ERROR",
        error: {
          message: "Groq API request failed."
        }
      });
    }

    // STREAM RESPONSE
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");

    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    if (!groqResponse.body) {
      throw new Error("Groq returned an empty stream.");
    }

    const reader = groqResponse.body.getReader();

    try {
      while (true) {
        const { value, done } = await reader.read();

        if (done) break;

        if (res.destroyed || res.writableEnded) {
          await reader.cancel();
          break;
        }

        res.write(Buffer.from(value));
      }

      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } catch (streamError) {
      console.error("Streaming error:", streamError);

      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
    }

  } catch (error) {
    console.error("Bubble AI server error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        code: "INTERNAL_SERVER_ERROR",
        error: {
          message: "Something went wrong. Please try again later."
        }
      });
    }

    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  }
}
