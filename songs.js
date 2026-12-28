// The practice pieces that come with the page; both are in the public domain.
const FRERE = `F4/1=Frè- G4/1=re A4/1=Jac- F4/1=ques | F4/1=Frè- G4/1=re A4/1=Jac- F4/1=ques
 A4/1=Dor- Bb4/1=mez- C5/2=vous? | A4/1=Dor- Bb4/1=mez- C5/2=vous?
 C5/.5=Son- D5/.5=nez C5/.5=les Bb4/.5=ma- A4/1=ti- F4/1=nes! | C5/.5=Son- D5/.5=nez C5/.5=les Bb4/.5=ma- A4/1=ti- F4/1=nes!
 F4/1=Din, C4/1=dan, F4/2=don. | F4/1=Din, C4/1=dan, F4/2=don.`;
const SONGS = [
  { id: 'frere-jacques', title: 'Frère Jacques (round for 3 voices)', composer: 'Traditional, France', fifths: -1, mode: 'major', time: [4, 4], tempo: 108,
    parts: [{ name: 'Voice 1', line: FRERE + ' r/16' }, { name: 'Voice 2', line: 'r/8 ' + FRERE + ' r/8' }, { name: 'Voice 3', line: 'r/16 ' + FRERE }],
    sections: [{ name: 'One voice', from: 1 }, { name: 'Two voices', from: 3 }, { name: 'All three', from: 5 }, { name: 'Ending', from: 9 }] },
  { id: 'ode-to-joy', title: 'Ode to Joy (two hands, simple)', composer: 'Ludwig van Beethoven', fifths: 2, mode: 'major', time: [4, 4], tempo: 100,
    parts: [
      { name: 'Right hand', line: `F#4/1=Freu- F#4/1=de, G4/1=schö- A4/1=ner | A4/1=Göt- G4/1=ter- F#4/1=fun- E4/1=ken, | D4/1=Toch- D4/1=ter E4/1=aus F#4/1=E- | F#4/1.5=ly- E4/.5=si- E4/2=um,
 F#4/1=wir F#4/1=be- G4/1=tre- A4/1=ten | A4/1=feu- G4/1=er- F#4/1=trun- E4/1=ken, | D4/1=Himm- D4/1=li- E4/1=sche, F#4/1=dein | E4/1.5=Hei- D4/.5=lig- D4/2=tum!
 E4/1=Dei- E4/1=ne F#4/1=Zau- D4/1=ber | E4/1=bin- F#4/.5=den G4/.5 F#4/1=wie- D4/1=der, | E4/1=was F#4/.5=die G4/.5 F#4/1=Mo- E4/1=de | D4/1=streng E4/1=ge- A3/2=teilt;
 F#4/1=al- F#4/1=le G4/1=Men- A4/1=schen | A4/1=wer- G4/1=den F#4/1=Brü- E4/1=der, | D4/1=wo D4/1=dein E4/1=sanf- F#4/1=ter | E4/1.5=Flü- D4/.5=gel D4/2=weilt.` },
      { name: 'Left hand', clef: 'bass', line: `D3+A3/4 | D3+A3/2 A2+E3/2 | D3+A3/4 | D3+A3/2 A2+E3/2 | D3+A3/4 | D3+A3/2 A2+E3/2 | D3+A3/4 | A2+E3/2 D3+F#3/2
 A2+E3/2 D3+F#3/2 | A2+E3/2 D3+F#3/2 | A2+E3/2 A2+E3/2 | D3+F#3/2 A2+E3/2 | D3+A3/4 | D3+A3/2 A2+E3/2 | D3+A3/4 | A2+E3/2 D3+F#3/2` }],
    sections: [{ name: 'A', from: 1 }, { name: 'A again', from: 5 }, { name: 'B', from: 9 }, { name: 'A last time', from: 13 }] }
];
if (typeof module !== 'undefined') module.exports = SONGS;
