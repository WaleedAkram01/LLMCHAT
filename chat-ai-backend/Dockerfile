FROM node:20-bookworm-slim

# Chrome is installed below, so puppeteer must not download its own copy
ENV PUPPETEER_SKIP_DOWNLOAD=true

WORKDIR /home/node/app

# openssl: needed by Prisma. Chrome: turns invoices into PDF files.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl wget fonts-liberation fonts-noto-color-emoji \
    && wget -q -O /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
    && apt-get install -y --no-install-recommends /tmp/chrome.deb \
    && rm -rf /tmp/chrome.deb /var/lib/apt/lists/*

COPY package*.json ./
# Installs the exact locked versions. openai 4 lists zod 3 as an optional peer,
# but this app uses zod 4 only for its own checks, so that conflict is harmless.
RUN npm ci --legacy-peer-deps

COPY --chown=node:node . .
RUN npx prisma generate && mkdir -p src/uploads && chown node:node src/uploads

EXPOSE 8080

USER node
CMD [ "node", "server.js" ]
