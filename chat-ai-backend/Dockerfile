FROM node:20-slim

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD true

RUN mkdir -p /home/node/app/node_modules && chown -R node:node /home/node/app

RUN chmod 777 /home/node/app
WORKDIR /home/node/app

COPY package*.json ./

RUN apt-get update \
    && apt-get install -y wget gnupg \
    && wget -q -O - https://dl-ssl.google.com/linux/linux_signing_key.pub | apt-key add - \
    && sh -c 'echo "deb [arch=amd64] http://dl.google.com/linux/chrome/deb/ stable main" >> /etc/apt/sources.list.d/google.list' \
    && apt-get update \
    && apt-get install -y google-chrome-stable fonts-ipafont-gothic fonts-wqy-zenhei fonts-opensymbol fonts-noto-color-emoji fonts-thai-tlwg fonts-kacst fonts-freefont-ttf libxss1 \
      --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*
RUN npm install
RUN npm install --arch=x64 --platform=linux sharp
RUN npm i --os=linux --cpu=x64 sharp@0.32 --ignore-engines

COPY --chown=node:node . .

EXPOSE 8080

USER node
CMD [ "node", "server.js" ]
