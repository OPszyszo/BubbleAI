export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ reply: "Method not allowed" });
  }

  const { message } = req.body;

  if (!message || typeof message !== "string") {
    return res.status(400).json({ reply: "Brak wiadomości" });
  }

  try {
    const GROQ_API_KEY = process.env.GROQ_API_KEY;
    if (!GROQ_API_KEY) {
      throw new Error("Brak klucza GROQ_API_KEY w zmiennych środowiskowych");
    }

    const groqResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "qwen/qwen3-32b",   // nowy model
        messages: [
          {
            role: "system",
            content: "Jesteś Bubble 3.0 – najnowszym modelem AI. Odpowiadasz po polsku, używasz markdown (pogrubienia, listy, kursywa). Jesteś pomocny, nowoczesny i błyskotliwy.",
          },
          { role: "user", content: message },
        ],
        temperature: 0.6,
        max_tokens: 4096,
        top_p: 0.95,
        // stream: false (domyślnie)
      }),
    });

    const data = await groqResponse.json();
    if (data.error) {
      throw new Error(data.error.message);
    }
    const reply = data.choices?.[0]?.message?.content || "Brak odpowiedzi z Groq";
    res.status(200).json({ reply });
  } catch (err) {
    console.error(err);
    res.status(500).json({ reply: "Błąd serwera: " + err.message });
  }
}
