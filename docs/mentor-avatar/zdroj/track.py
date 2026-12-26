# Body obličeje ze snímků nahrávky (MediaPipe, model face_landmarker.task) -> track.pkl
import mediapipe as mp, numpy as np, glob, pickle, time
from mediapipe.tasks.python import vision, BaseOptions
from PIL import Image
o=vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path='face.task'),running_mode=vision.RunningMode.VIDEO,output_face_blendshapes=True,output_facial_transformation_matrixes=True,min_face_detection_confidence=.2,min_face_presence_confidence=.2,min_tracking_confidence=.2)
L=vision.FaceLandmarker.create_from_options(o); R={}; F=sorted(glob.glob('snimky/f*.png')); t=time.time()
for i,f in enumerate(F):
    a=np.full((620,620,3),255,np.uint8); a[105:515,105:515]=np.asarray(Image.open(f).convert('RGB'))
    r=L.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB,data=a),i*33)
    if r.face_landmarks: R[i]=(np.array([(p.x*620-105,p.y*620-105,p.z*620) for p in r.face_landmarks[0]]),{b.category_name:b.score for b in r.face_blendshapes[0]},np.array(r.facial_transformation_matrixes[0]))
pickle.dump(R,open('track.pkl','wb')); print(len(F),len(R),round(time.time()-t,1))
