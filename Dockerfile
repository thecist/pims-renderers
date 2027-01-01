FROM node:24-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4
WORKDIR /app
COPY table table
COPY pages pages
COPY sticky sticky
COPY common common
USER node
ENV PIMS_RENDERER_BIND=0.0.0.0
EXPOSE 4173
CMD ["node", "table/serve.js"]
