
export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const query = typeof req.query.q === "string"
      ? req.query.q.trim().slice(0, 120)
      : "";

    if (!query) {
      return res.status(400).json({
        error: "Missing image search query."
      });
    }

    const params = new URLSearchParams({
      action: "query",
      format: "json",
      origin: "*",
      generator: "search",
      gsrsearch: `filetype:bitmap ${query}`,
      gsrnamespace: "6",
      gsrlimit: "8",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: "1000"
    });

    const response = await fetch(
      `https://commons.wikimedia.org/w/api.php?${params.toString()}`,
      {
        headers: {
          "User-Agent": "BubbleAI/3.6 (image search)"
        }
      }
    );

    if (!response.ok) {
      throw new Error("Image search provider unavailable.");
    }

    const data = await response.json();
    const pages = Object.values(data.query?.pages || {});

    const images = pages
      .filter(page => page.imageinfo?.[0])
      .map(page => {
        const info = page.imageinfo[0];
        const metadata = info.extmetadata || {};

        const clean = value => {
          if (!value) return "";
          return String(value.value || value)
            .replace(/<[^>]*>/g, "")
            .trim();
        };

        return {
          title: page.title.replace(/^File:/, ""),
          image: info.thumburl || info.url,
          source: info.descriptionurl,
          author: clean(metadata.Artist),
          license: clean(metadata.LicenseShortName),
          licenseUrl: clean(metadata.LicenseUrl)
        };
      })
      .filter(item => item.image && item.source);

    res.setHeader("Cache-Control", "public, max-age=3600");

    return res.status(200).json({
      query,
      images
    });

  } catch (error) {
    console.error("Image search error:", error);

    return res.status(500).json({
      error: "Could not search for images."
    });
  }
}
