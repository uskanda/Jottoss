// FxTwitter の応答の例。Quik の server/test/fixtures/x/ から引き継いだ。値は作り物である。

export const fxPhotos = {
  "code": 200,
  "message": "OK",
  "tweet": {
    "id": "1800000000000000001",
    "url": "https://x.com/someone/status/1800000000000000001",
    "text": "写真2枚と記事 https://example.com/article #tag",
    "raw_text": {
      "text": "写真2枚と記事 https://t.co/aaaa #tag https://t.co/media",
      "display_text_range": [
        0,
        40
      ],
      "facets": [
        {
          "type": "url",
          "indices": [
            8,
            31
          ],
          "original": "https://t.co/aaaa",
          "replacement": "https://example.com/article",
          "display": "example.com/article"
        },
        {
          "type": "hashtag",
          "indices": [
            32,
            36
          ],
          "original": "tag"
        },
        {
          "type": "url",
          "indices": [
            37,
            50
          ],
          "original": "https://t.co/bbbb",
          "replacement": "https://example.com/article",
          "display": "example.com/article"
        },
        {
          "type": "url",
          "indices": [
            51,
            70
          ],
          "original": "https://t.co/cccc",
          "replacement": "https://x.com/someone/status/1800000000000000001",
          "display": "x.com/someone/status/…"
        },
        {
          "type": "url",
          "indices": [
            71,
            90
          ],
          "original": "https://t.co/dddd",
          "replacement": "https://x.com/other/status/1700000000000000000",
          "display": "x.com/other/status/…"
        },
        {
          "type": "media",
          "indices": [
            91,
            114
          ],
          "id": "1800000000000000010",
          "display": "pic.x.com/media",
          "original": "https://t.co/media",
          "replacement": "https://x.com/someone/status/1800000000000000001/photo/1"
        }
      ]
    },
    "media": {
      "all": [
        {
          "type": "photo",
          "id": "1800000000000000010",
          "url": "https://pbs.twimg.com/media/AAAA.jpg?name=orig",
          "width": 1920,
          "height": 1080
        },
        {
          "type": "photo",
          "id": "1800000000000000011",
          "url": "https://pbs.twimg.com/media/BBBB.png?name=orig",
          "width": 800,
          "height": 600
        },
        {
          "type": "mosaic_photo",
          "id": "1800000000000000001",
          "url": "https://mosaic.fxtwitter.com/jpeg/1800000000000000001/AAAA/BBBB",
          "width": 2720,
          "height": 1080
        }
      ],
      "photos": [
        {
          "type": "photo",
          "id": "1800000000000000010",
          "url": "https://pbs.twimg.com/media/AAAA.jpg?name=orig",
          "width": 1920,
          "height": 1080
        },
        {
          "type": "photo",
          "id": "1800000000000000011",
          "url": "https://pbs.twimg.com/media/BBBB.png?name=orig",
          "width": 800,
          "height": 600
        }
      ]
    },
    "author": {
      "id": "1",
      "name": "someone",
      "screen_name": "someone"
    },
    "provider": "twitter"
  }
};

export const fxVideo = {
  "code": 200,
  "message": "OK",
  "tweet": {
    "id": "1800000000000000002",
    "url": "https://x.com/someone/status/1800000000000000002",
    "text": "動画とGIF",
    "raw_text": {
      "text": "動画とGIF https://t.co/media",
      "display_text_range": [
        0,
        6
      ],
      "facets": []
    },
    "media": {
      "all": [
        {
          "type": "video",
          "id": "1800000000000000020",
          "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1920x1080/high.mp4?tag=14",
          "thumbnail_url": "https://pbs.twimg.com/ext_tw_video_thumb/1800000000000000020/pu/img/thumb.jpg",
          "duration": 9.3,
          "width": 1920,
          "height": 1080,
          "format": "video/mp4",
          "formats": [
            {
              "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/pl/list.m3u8?tag=14",
              "container": "m3u8"
            },
            {
              "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/480x270/low.mp4?tag=14",
              "bitrate": 256000,
              "container": "mp4",
              "codec": "h264"
            },
            {
              "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1920x1080/high.mp4?tag=14",
              "bitrate": 10368000,
              "container": "mp4",
              "codec": "h264"
            },
            {
              "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/1280x720/mid.mp4?tag=14",
              "bitrate": 2176000,
              "container": "mp4",
              "codec": "h264"
            }
          ],
          "variants": [
            {
              "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/pl/list.m3u8?tag=14",
              "bitrate": 0,
              "content_type": "application/x-mpegURL"
            },
            {
              "url": "https://video.twimg.com/ext_tw_video/1800000000000000020/pu/vid/480x270/low.mp4?tag=14",
              "bitrate": 256000,
              "content_type": "video/mp4"
            }
          ]
        },
        {
          "type": "gif",
          "id": "1800000000000000021",
          "url": "https://video.twimg.com/tweet_video/GIF.mp4",
          "thumbnail_url": "https://pbs.twimg.com/tweet_video_thumb/GIF.jpg",
          "duration": 0,
          "width": 320,
          "height": 240,
          "format": "video/mp4",
          "formats": [
            {
              "url": "https://video.twimg.com/tweet_video/GIF.mp4",
              "bitrate": 0,
              "container": "mp4"
            }
          ]
        },
        {
          "type": "video",
          "id": "1800000000000000022",
          "url": "https://evil.example.com/video.mp4",
          "duration": 1,
          "width": 10,
          "height": 10,
          "formats": [
            {
              "url": "https://evil.example.com/video.mp4",
              "bitrate": 1000,
              "container": "mp4"
            }
          ]
        }
      ]
    },
    "author": {
      "id": "1",
      "name": "someone",
      "screen_name": "someone"
    },
    "provider": "twitter"
  }
};
