import OpenAI from 'openai';

const createOpenAIClient = (apiKey, baseURL) => {
  
  const client = new OpenAI({
    apiKey,
    baseURL,
  });

  return client;
};

export { createOpenAIClient };
