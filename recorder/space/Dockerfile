# Thandi's clip recorder for a free Hugging Face Space (Docker, CPU basic).
# It pulls the recorder from the project's own public repo when the Space builds.
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 user
WORKDIR /home/user
RUN git clone --depth 1 https://github.com/IkechukwuObi/threat-city-africa.git repo
RUN pip install --no-cache-dir -r repo/recorder/requirements.txt
USER user
ENV CLIP_MODEL_DIR=/tmp/kokoro PYTHONUNBUFFERED=1
EXPOSE 7860
CMD ["python", "repo/recorder/space/app.py"]
