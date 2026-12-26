# Postavička mentora

Vlastní 3D postavička (kluk, krátké vlasy, vlastní ruce) vymodelovaná v Blenderu. Stojí přímo na grafu, bez kolečka.

- V appce: `components/MentorFace.tsx` kreslí, `services/mentorPlayer.ts` přehrává, `services/mentorPose.ts` vybírá situaci, snímky jsou v `assets/mentor/`.
- Zdroj: `zdroj/`. `memo.py` a `tools3d.py` jsou model, `anim.py` pohyb a ruce, `motion.json` a `brows.npy` změřený pohyb hlavy.
- Nové vykreslení: Python 3.13 s balíčky `bpy`, `numpy`, `scipy`, `scikit-image` a `pillow`. V `zdroj/` spustit `bash all.sh` (1 046 snímků do `film/`, asi 35 minut na 4 jádrech) a potom `python listy.py`.
- Filipova nahrávka ani obrázky Memoji do repozitáře nepatří. Je veřejný a Memoji patří Applu.
