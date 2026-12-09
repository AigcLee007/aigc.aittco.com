const {
  parseGeminiNativeResponse,
  summarizeGeminiNativeResponse,
} = require("./geminiNativeResponse.cjs");

describe("Gemini native response images", () => {
  it("normalizes inline base64 data into an image data URI", () => {
    const result = parseGeminiNativeResponse({
      candidates: [{
        content: {
          parts: [{ inlineData: { mimeType: "image/png", data: "iVBORw0KGgo=" } }],
        },
      }],
    });

    expect(result.images).toEqual(["data:image/png;base64,iVBORw0KGgo="]);
  });

  it("preserves an image URL returned in inlineData.data", () => {
    const url = "https://images.example/generated.png?token=temporary";
    const result = parseGeminiNativeResponse({
      candidates: [{
        content: {
          parts: [{ inlineData: { mimeType: "image/png", data: url } }],
        },
      }],
    });

    expect(result.images).toEqual([url]);
  });

  it("accepts a fileData URL and snake-case inline data", () => {
    const fileUrl = "https://images.example/from-file-data.webp";
    const result = parseGeminiNativeResponse({
      candidates: [{
        content: {
          parts: [
            { fileData: { mimeType: "image/webp", fileUri: fileUrl } },
            { inline_data: { mime_type: "image/jpeg", data: "/9j/4AAQ" } },
          ],
        },
      }],
    });

    expect(result.images).toEqual([
      fileUrl,
      "data:image/jpeg;base64,/9j/4AAQ",
    ]);
  });

  it("reads URL and base64 values from common image result collections", () => {
    const result = parseGeminiNativeResponse({
      data: [
        { url: "https://images.example/result.webp" },
        { b64_json: "R0lGODlh" },
      ],
    });

    expect(result.images).toEqual([
      "https://images.example/result.webp",
      "data:image/gif;base64,R0lGODlh",
    ]);
  });

  it("accepts an image URL object when the response has no candidates", () => {
    const url = "https://images.example/data-object.png";
    const result = parseGeminiNativeResponse({ data: { image_url: { url } } });

    expect(result.images).toEqual([url]);
  });

  it("extracts a Markdown image URL from a Gemini text part", () => {
    const url = "https://images.example/generated.png?sig=private";
    const result = parseGeminiNativeResponse({
      candidates: [{ content: { parts: [{ text: `![generated image](${url})` }] } }],
    });

    expect(result.images).toEqual([url]);
    expect(result.text).toBe(`![generated image](${url})`);
  });

  it("extracts an embedded image data URI from a Gemini text part", () => {
    const dataUri = "data:image/png;base64,iVBORw0KGgo=";
    const result = parseGeminiNativeResponse({
      candidates: [{ content: { parts: [{ text: `![generated image](${dataUri})` }] } }],
    });

    expect(result.images).toEqual([dataUri]);
  });

  it("does not interpret an ordinary website link in text as a generated image", () => {
    const result = parseGeminiNativeResponse({
      candidates: [{ content: { parts: [{ text: "Read more at https://example.com/about" }] } }],
    });

    expect(result.images).toEqual([]);
  });

  it("retains text parts without treating ordinary text as an image", () => {
    const result = parseGeminiNativeResponse({
      candidates: [{ content: { parts: [{ text: "Image generated." }] } }],
    });

    expect(result).toEqual({ images: [], text: "Image generated." });
  });

  it("summarizes response shape without retaining text, URLs, or image bytes", () => {
    const summary = summarizeGeminiNativeResponse({
      candidates: [{
        finishReason: "STOP",
        content: {
          parts: [
            { text: "private generated text" },
            { inlineData: { mimeType: "image/png", data: "private-image-bytes" } },
            { fileData: { mimeType: "image/png", fileUri: "https://private.example/image.png" } },
          ],
        },
      }],
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34 },
    });
    const serialized = JSON.stringify(summary);

    expect(summary.candidateCount).toBe(1);
    expect(summary.candidates[0]).toMatchObject({ finishReason: "STOP", partCount: 3 });
    expect(summary.candidates[0].parts[0]).toMatchObject({ textLength: 22, textContainsUrl: false });
    expect(summary.candidates[0].parts[1]).toMatchObject({
      keys: ["inlineData"],
      inlineData: { mimeType: "image/png", dataLength: 19 },
    });
    expect(summary.usageMetadata).toEqual({
      promptTokenCount: 12,
      candidatesTokenCount: 34,
    });
    expect(serialized).not.toContain("private generated text");
    expect(serialized).not.toContain("private-image-bytes");
    expect(serialized).not.toContain("private.example");
  });
});
