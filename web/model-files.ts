// Both the offline installer and the hosted editor verify these exact files.
// The MediaPipe entries are the fallback/segmentation models. The ONNX
// entries are the default face tracker: the YuNet 2026may detector (MIT,
// OpenCV Zoo weights via the pollen-robotics mirror) plus FaceMesh 468
// weights exported to ONNX by yakhyo/mediapipe-face-mesh-onnx (Apache-2.0;
// the weights originate from Google's MediaPipe releases, also Apache-2.0),
// plus MediaPipe's canonical face model for pose fitting.
export const modelFiles = {
  face: {
    file: "face_landmarker.task",
    url: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    sha256: "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff",
  },
  segment: {
    file: "selfie_segmenter.tflite",
    url: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite",
    sha256: "191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b",
  },
  detector: {
    file: "face_detection_yunet_2026may.onnx",
    url: "https://huggingface.co/pollen-robotics/face_detection_yunet_2026may/resolve/main/face_detection_yunet_2026may.onnx",
    sha256: "ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0",
  },
  mesh: {
    file: "face_mesh_Nx3x192x192.onnx",
    url: "https://github.com/yakhyo/mediapipe-face-mesh-onnx/releases/download/weights/face_mesh_Nx3x192x192.onnx",
    sha256: "3ca77cf59c18e4da0eccb46695bf604683fa564253e3385892981a5c274fb10f",
  },
  canonical: {
    file: "canonical_face_model.obj",
    url: "https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj",
    sha256: "8bac80443397e113f41a8b565ea72c59390bc031d9defab289dba7bc0c54e618",
  },
} as const;
