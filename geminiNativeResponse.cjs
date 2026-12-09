const inferImageMimeType = (base64, fallback = "image/png") => {
  if (base64.startsWith("/9j/")) return "image/jpeg";
  if (base64.startsWith("iVBOR")) return "image/png";
  if (base64.startsWith("R0lGOD")) return "image/gif";
  if (base64.startsWith("UklGR")) return "image/webp";
  return fallback;
};

const normalizeImageValue = (value, mimeType = "image/png") => {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed)) {
    return trimmed;
  }

  const base64 = trimmed.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return "";
  return `data:${inferImageMimeType(base64, mimeType)};base64,${base64}`;
};

const getImageUrl = (value) => {
  if (typeof value === "string") return normalizeImageValue(value);
  if (!value || typeof value !== "object") return "";

  const nestedImageUrl = value.image_url || value.imageUrl;
  const imageUrl =
    value.url ||
    (typeof nestedImageUrl === "object" ? nestedImageUrl?.url : nestedImageUrl) ||
    value.src;
  const mimeType = value.mimeType || value.mime_type || value.contentType || "image/png";
  if (imageUrl) return normalizeImageValue(imageUrl, mimeType);

  const base64 = value.b64_json || value.base64 || value.data;
  if (base64) return normalizeImageValue(base64, mimeType);
  return "";
};

const extractMarkdownImageUrls = (text) => {
  const images = [];
  const markdownImagePattern = /!\[[^\]]*\]\((https?:\/\/[^\s)]+|data:image\/[^\s)]+)(?:\s+[^)]*)?\)/gi;
  let match;
  while ((match = markdownImagePattern.exec(text))) {
    const image = normalizeImageValue(match[1]);
    if (image) images.push(image);
  }
  return images;
};

const parseGeminiNativeResponse = (response = {}) => {
  const responseObject = response && typeof response === "object" ? response : {};
  const images = [];
  const seenImages = new Set();
  let text = "";
  const addImage = (value, mimeType) => {
    const image = normalizeImageValue(value, mimeType);
    if (image && !seenImages.has(image)) {
      seenImages.add(image);
      images.push(image);
    }
  };

  const candidates = Array.isArray(responseObject.candidates) ? responseObject.candidates : [];
  for (const candidate of candidates) {
    const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
    for (const part of parts) {
      const inlineData = part.inlineData || part.inline_data;
      if (inlineData?.data) {
        addImage(inlineData.data, inlineData.mimeType || inlineData.mime_type);
      }

      const fileData = part.fileData || part.file_data;
      if (fileData?.fileUri || fileData?.file_uri) {
        addImage(fileData.fileUri || fileData.file_uri, fileData.mimeType || fileData.mime_type);
      }

      if (typeof part.text === "string") {
        text += part.text;
        extractMarkdownImageUrls(part.text).forEach((image) => addImage(image));
      }
    }
  }

  for (const collection of [responseObject.images, responseObject.data]) {
    const items = Array.isArray(collection) ? collection : collection ? [collection] : [];
    for (const item of items) addImage(getImageUrl(item));
  }

  return { images, text };
};

const summarizePart = (part = {}) => {
  const summary = { keys: Object.keys(part).sort() };
  const inlineData = part.inlineData || part.inline_data;
  if (inlineData && typeof inlineData === "object") {
    const data = inlineData.data;
    summary.inlineData = {
      keys: Object.keys(inlineData).sort(),
      mimeType: inlineData.mimeType || inlineData.mime_type || null,
      dataType: typeof data,
      dataLength: typeof data === "string" ? data.length : null,
      dataLooksLikeUrl: typeof data === "string" && /^https?:\/\//i.test(data.trim()),
    };
  }

  const fileData = part.fileData || part.file_data;
  if (fileData && typeof fileData === "object") {
    const fileUri = fileData.fileUri || fileData.file_uri;
    summary.fileData = {
      keys: Object.keys(fileData).sort(),
      mimeType: fileData.mimeType || fileData.mime_type || null,
      fileUriType: typeof fileUri,
      fileUriLooksLikeUrl: typeof fileUri === "string" && /^https?:\/\//i.test(fileUri.trim()),
    };
  }

  if (typeof part.text === "string") {
    summary.textLength = part.text.length;
    summary.textHasMarkdownImage = /!\[[^\]]*\]\((?:https?:\/\/|data:image\/)/i.test(part.text);
    summary.textHasImageDataUri = /data:image\/[^;,]+;base64,/i.test(part.text);
    summary.textContainsUrl = /https?:\/\//i.test(part.text);
  }
  return summary;
};

const summarizeGeminiNativeResponse = (response = {}) => {
  const responseObject = response && typeof response === "object" ? response : {};
  const candidates = Array.isArray(responseObject.candidates) ? responseObject.candidates : [];
  const usage = responseObject.usageMetadata || responseObject.usage_metadata || {};
  const usageFields = [
    "promptTokenCount",
    "candidatesTokenCount",
    "totalTokenCount",
    "thoughtsTokenCount",
    "prompt_token_count",
    "candidates_token_count",
    "total_token_count",
  ];
  const usageMetadata = Object.fromEntries(
    usageFields
      .filter((key) => usage[key] !== undefined && usage[key] !== null)
      .map((key) => [key, usage[key]]),
  );

  return {
    topLevelKeys: Object.keys(responseObject).sort(),
    candidateCount: candidates.length,
    candidates: candidates.slice(0, 4).map((candidate) => {
      const parts = Array.isArray(candidate.content?.parts) ? candidate.content.parts : [];
      return {
        finishReason: candidate.finishReason || candidate.finish_reason || null,
        partCount: parts.length,
        parts: parts.slice(0, 8).map(summarizePart),
      };
    }),
    usageMetadata: Object.keys(usageMetadata).length ? usageMetadata : null,
  };
};

module.exports = { parseGeminiNativeResponse, summarizeGeminiNativeResponse };
