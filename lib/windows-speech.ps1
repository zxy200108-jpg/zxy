$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
$inputData=[Console]::In.ReadToEnd()|ConvertFrom-Json
Add-Type -AssemblyName System.Speech
$speaker=New-Object System.Speech.Synthesis.SpeechSynthesizer
try{
 $chinese=$speaker.GetInstalledVoices()|Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.Name -like 'zh-*'}|Select-Object -First 1
 if($chinese){$speaker.SelectVoice($chinese.VoiceInfo.Name)}
 $speaker.Rate=[Math]::Max(-5,[Math]::Min(5,[int]$inputData.rate))
 $speaker.SetOutputToWaveFile([string]$inputData.output)
 $speaker.Speak([string]$inputData.text)
}finally{$speaker.Dispose()}
